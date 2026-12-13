import database from '../database/db.js';
import { calculateServiceFee } from './financialController.js';

/**
 * Recalculates an existing invoice's subtotal, service fee, grand total, and payment status
 * whenever line items on an invoiced work order are added, replaced, or deleted.
 */
async function syncInvoiceIfPresent(requestId) {
    if (!requestId) return;
    const transaction = await database.get(
        'SELECT * FROM financial_transactions WHERE request_id = ?',
        [requestId]
    );
    if (!transaction) return;

    const totalRow = await database.get(
        'SELECT COALESCE(SUM(total_price), 0) as total FROM service_records WHERE request_id = ?',
        [requestId]
    );
    const subtotal = parseFloat(totalRow?.total) || 0;
    const serviceFee = calculateServiceFee(subtotal);
    const markup = parseFloat(transaction.spare_parts_markup) || 0;
    const grandTotal = subtotal + serviceFee + markup;
    const amountPaid = parseFloat(transaction.amount_paid) || 0;

    let paymentStatus = 'Pending';
    if (grandTotal > 0 && amountPaid >= grandTotal) {
        paymentStatus = 'Paid';
    } else if (amountPaid > 0) {
        paymentStatus = 'Partial';
    }

    await database.run(
        `UPDATE financial_transactions
         SET total_amount_due = ?, service_fee = ?, payment_status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [grandTotal, serviceFee, paymentStatus, transaction.id]
    );

    const { updateMaintenanceLedger } = await import('../utils/maintenance-helper.js');
    await updateMaintenanceLedger(requestId);
}

/**
 * Service Record Controller
 * Manages the granular details of services performed (parts, labor, notes).
 */
const serviceRecordController = {
    /**
     * Retrieve all service records with optional request filtering.
     */
    getAllRecords: async (req, res) => {
        try {
            const { requestId } = req.query;

            let query = `
                SELECT sr.*, si.item_name, si.item_name_ar, si.category, u.name as staff_name
                FROM service_records sr
                JOIN service_items si ON sr.item_id = si.id
                LEFT JOIN users u ON sr.user_id = u.id
                WHERE 1=1
            `;
            const params = [];

            if (requestId) {
                query += ' AND sr.request_id = ?';
                params.push(requestId);
            }

            query += ' ORDER BY sr.service_date DESC, sr.id ASC';

            const records = await database.query(query, params);
            res.json({ success: true, data: records });
        } catch (error) {
            console.error('SERVER_RECORD_ERROR:', error);
            res.status(500).json({ error: 'Failed to fetch records' });
        }
    },

    /**
     * Log a single service entry.
     */
    createRecord: async (req, res) => {
        try {
            const { requestId, serviceDate, mileage, itemId, quantity, unitPrice, notes } = req.body;
            const userId = req.user.id;

            if (!requestId || !itemId || !quantity || !unitPrice) {
                return res.status(400).json({ error: 'Missing required fields' });
            }

            const qty = parseFloat(quantity) || 1;
            const price = parseFloat(unitPrice) || 0;
            const totalPrice = qty * price;

            const result = await database.run(
                `INSERT INTO service_records (request_id, service_date, mileage, user_id, item_id, quantity, unit_price, total_price, notes)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [requestId, serviceDate || new Date().toISOString().split('T')[0], mileage ?? null, userId ?? null, itemId, qty, price, totalPrice, notes ?? null]
            );

            await syncInvoiceIfPresent(requestId);
            res.status(201).json({ success: true, data: { id: result.id, totalPrice } });
        } catch (error) {
            console.error('SERVER_RECORD_ERROR:', error);
            res.status(500).json({ error: `Failed to create record: ${error.code || error.message}` });
        }
    },

    /**
     * Bulk log multiple service entries in a single transaction.
     */
    bulkCreateRecords: async (req, res) => {
        try {
            const { requestId, serviceDate, mileage, items } = req.body;
            const userId = req.user.id;

            if (!requestId || !items || !Array.isArray(items) || items.length === 0) {
                return res.status(400).json({ error: 'Request ID and items array required' });
            }

            const tx = await database.beginTransaction();

            try {
                let grandTotal = 0;
                const recordIds = [];

                for (const item of items) {
                    const { itemId, quantity, unitPrice, notes } = item;
                    const qty = parseFloat(quantity) || 1;
                    const price = parseFloat(unitPrice) || 0;
                    const totalPrice = qty * price;
                    grandTotal += totalPrice;

                    const result = await database.run(
                        `INSERT INTO service_records (request_id, service_date, mileage, user_id, item_id, quantity, unit_price, total_price, notes)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        [requestId, serviceDate || new Date().toISOString().split('T')[0], mileage ?? null, userId ?? null, itemId, qty, price, totalPrice, notes ?? null],
                        tx
                    );

                    recordIds.push(result.id);
                }

                await database.commit(tx);
                await syncInvoiceIfPresent(requestId);
                res.status(201).json({ success: true, data: { recordIds, grandTotal } });
            } catch (error) {
                await database.rollback(tx);
                throw error;
            }
        } catch (error) {
            console.error('SERVER_RECORD_ERROR:', error);
            res.status(500).json({ error: `Failed to create records: ${error.code || error.message}` });
        }
    },

    /**
     * Update or replace an individual service record entry, syncing any linked invoice.
     */
    updateRecord: async (req, res) => {
        try {
            const { itemId, itemName, itemNameAr, quantity, unitPrice, notes } = req.body;
            const existing = await database.get('SELECT * FROM service_records WHERE id = ?', [req.params.id]);

            if (!existing) {
                return res.status(404).json({ error: 'Record not found' });
            }

            const qty = parseFloat(quantity) || 1;
            const price = parseFloat(unitPrice) || 0;
            const totalPrice = qty * price;

            let resolvedItemId = existing.item_id;
            if (itemId) {
                resolvedItemId = parseInt(itemId, 10);
            } else if (itemName || itemNameAr) {
                const name = (itemName || itemNameAr || '').trim();
                const nameAr = (itemNameAr || itemName || '').trim();
                if (name) {
                    const catalogMatch = await database.get(
                        'SELECT id FROM service_items WHERE item_name = ? OR item_name_ar = ? LIMIT 1',
                        [name, nameAr]
                    );
                    if (catalogMatch?.id) {
                        resolvedItemId = catalogMatch.id;
                    } else {
                        const inserted = await database.run(
                            `INSERT INTO service_items (item_name, item_name_ar, category, sale_price)
                             VALUES (?, ?, 'Service', ?)`,
                            [name, nameAr, price]
                        );
                        resolvedItemId = inserted.id;
                    }
                }
            }

            await database.run(
                `UPDATE service_records 
                 SET item_id = ?, quantity = ?, unit_price = ?, total_price = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [resolvedItemId, qty, price, totalPrice, notes !== undefined ? (notes ?? null) : existing.notes, req.params.id]
            );

            await syncInvoiceIfPresent(existing.request_id);
            res.json({ success: true, message: 'Record updated' });
        } catch (error) {
            console.error('SERVER_RECORD_ERROR:', error);
            res.status(500).json({ error: 'Failed to update record' });
        }
    },

    /**
     * Remove an individual service record entry, syncing any linked invoice.
     */
    deleteRecord: async (req, res) => {
        try {
            const existing = await database.get('SELECT request_id FROM service_records WHERE id = ?', [req.params.id]);
            if (!existing) {
                return res.status(404).json({ error: 'Record not found' });
            }

            await database.run('DELETE FROM service_records WHERE id = ?', [req.params.id]);
            await syncInvoiceIfPresent(existing.request_id);

            res.json({ success: true, message: 'Record deleted' });
        } catch (error) {
            console.error('SERVER_RECORD_ERROR:', error);
            res.status(500).json({ error: 'Failed to delete record' });
        }
    }
};

export default serviceRecordController;
