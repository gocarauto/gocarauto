import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import database from '../database/db.js';
import serviceRecordController from '../controllers/serviceRecordController.js';
import financialController from '../controllers/financialController.js';
import { generateInvoiceHTML } from '../utils/invoice-viewer.js';

function mockRes() {
    return {
        statusCode: 200,
        body: null,
        headers: {},
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(key, val) {
            this.headers[key] = val;
            return this;
        },
        send(payload) {
            this.body = payload;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
}

describe('Invoice Item Replacement/Deletion & Invoice Number Reuse', () => {
    let clientId;
    let vehicleId;
    let requestId1;
    let requestId2;
    const createdItemIds = [];

    before(async () => {
        await database.connect();

        const clientRes = await database.run(
            "INSERT INTO clients (full_name, phone) VALUES ('Invoice Edit Test Client', '01099997777')"
        );
        clientId = clientRes.id;

        const vehicleRes = await database.run(
            "INSERT INTO vehicles (client_id, client_name, make, model, year) VALUES (?, 'Invoice Edit Test Client', 'Kia', 'Cerato', 2022)",
            [clientId]
        );
        vehicleId = vehicleRes.id;

        const item1 = await database.run(
            "INSERT INTO service_items (item_name, item_name_ar, category, sale_price) VALUES ('Test_Inv_Item_A', 'Test_Inv_Item_A', 'Service', 1000)"
        );
        const item2 = await database.run(
            "INSERT INTO service_items (item_name, item_name_ar, category, sale_price) VALUES ('Test_Inv_Item_B', 'Test_Inv_Item_B', 'Service', 2000)"
        );
        createdItemIds.push(item1.id, item2.id);

        const req1 = await database.run(
            "INSERT INTO service_requests (client_id, vehicle_id, client_name, vehicle_info, status, request_date) VALUES (?, ?, 'Invoice Edit Test Client', 'Kia Cerato 2022', 'Completed', '2099-01-10')",
            [clientId, vehicleId]
        );
        requestId1 = req1.id;

        const req2 = await database.run(
            "INSERT INTO service_requests (client_id, vehicle_id, client_name, vehicle_info, status, request_date) VALUES (?, ?, 'Invoice Edit Test Client', 'Kia Cerato 2022', 'Completed', '2099-01-11')",
            [clientId, vehicleId]
        );
        requestId2 = req2.id;

        await database.run(
            'INSERT INTO service_records (request_id, item_id, quantity, unit_price, total_price) VALUES (?, ?, 1, 1000, 1000)',
            [requestId1, item1.id]
        );
        await database.run(
            'INSERT INTO service_records (request_id, item_id, quantity, unit_price, total_price) VALUES (?, ?, 1, 2000, 2000)',
            [requestId1, item2.id]
        );
        await database.run(
            'INSERT INTO service_records (request_id, item_id, quantity, unit_price, total_price) VALUES (?, ?, 1, 1000, 1000)',
            [requestId2, item1.id]
        );
    });

    after(async () => {
        for (const reqId of [requestId1, requestId2]) {
            if (reqId) {
                await database.run('DELETE FROM financial_transactions WHERE request_id = ?', [reqId]);
                await database.run('DELETE FROM service_records WHERE request_id = ?', [reqId]);
                await database.run('DELETE FROM service_requests WHERE id = ?', [reqId]);
            }
        }
        if (vehicleId) await database.run('DELETE FROM vehicles WHERE id = ?', [vehicleId]);
        if (clientId) await database.run('DELETE FROM clients WHERE id = ?', [clientId]);
        for (const id of createdItemIds) {
            await database.run('DELETE FROM service_items WHERE id = ?', [id]);
        }
        // Clean up any replacement item created during test
        await database.run("DELETE FROM service_items WHERE item_name = 'Test_Inv_Item_Replaced'");
        await database.close();
    });

    test('replaces and deletes items on an invoiced work order and auto-syncs invoice totals', async () => {
        // 1. Generate invoice for requestId1 (subtotal = 3000, 15% fee = 450, total = 3450)
        const genRes = mockRes();
        await financialController.generateInvoice({ body: { requestId: requestId1 } }, genRes);
        assert.equal(genRes.statusCode, 201);
        assert.equal(genRes.body.data.totalAmountDue, 3450);

        const recs = await database.query('SELECT * FROM service_records WHERE request_id = ? ORDER BY id ASC', [requestId1]);
        assert.equal(recs.length, 2);

        // 2. Replace first item (1000 -> Test_Inv_Item_Replaced @ 500 x 2 = 1000? Let's use 1500 so subtotal changes to 3500)
        const updRes = mockRes();
        await serviceRecordController.updateRecord(
            {
                params: { id: recs[0].id },
                body: { itemName: 'Test_Inv_Item_Replaced', itemNameAr: 'Test_Inv_Item_Replaced', quantity: 1, unitPrice: 1500 }
            },
            updRes
        );
        assert.equal(updRes.statusCode, 200);

        const afterReplaceTx = await database.get('SELECT * FROM financial_transactions WHERE request_id = ?', [requestId1]);
        // New subtotal = 1500 + 2000 = 3500, 15% fee = 525, total = 4025
        assert.equal(parseFloat(afterReplaceTx.service_fee), 525);
        assert.equal(parseFloat(afterReplaceTx.total_amount_due), 4025);

        // 3. Delete second item (2000), leaving only 1500
        const delRes = mockRes();
        await serviceRecordController.deleteRecord({ params: { id: recs[1].id } }, delRes);
        assert.equal(delRes.statusCode, 200);

        const afterDeleteTx = await database.get('SELECT * FROM financial_transactions WHERE request_id = ?', [requestId1]);
        // New subtotal = 1500, 15% fee = 225, total = 1725
        assert.equal(parseFloat(afterDeleteTx.service_fee), 225);
        assert.equal(parseFloat(afterDeleteTx.total_amount_due), 1725);
    });

    test('increments from max sequence + 1 (never jumps back to 001 on historical gaps) and reuses latest if deleted', async () => {
        // Simulate historical gap: update requestId1's invoice to INV-2099-131 (leaving 001..130 unused)
        await database.run(
            "UPDATE financial_transactions SET invoice_number = 'INV-2099-131' WHERE request_id = ?",
            [requestId1]
        );

        // Next invoice must be INV-2099-132 (max + 1), NOT INV-2099-001
        const gen2 = mockRes();
        await financialController.generateInvoice({ body: { requestId: requestId2 } }, gen2);
        assert.equal(gen2.statusCode, 201);
        assert.equal(gen2.body.data.invoiceNumber, 'INV-2099-132');

        // Delete INV-2099-132
        const delInv = mockRes();
        await financialController.deleteInvoice({ params: { id: gen2.body.data.id } }, delInv);
        assert.equal(delInv.statusCode, 200);

        // Regenerate invoice for requestId2 -> must reuse INV-2099-132
        const regen2 = mockRes();
        await financialController.generateInvoice({ body: { requestId: requestId2 } }, regen2);
        assert.equal(regen2.statusCode, 201);
        assert.equal(regen2.body.data.invoiceNumber, 'INV-2099-132');
    });

    test('renders invoice viewer with toggle to hide/show the two company mobile numbers', async () => {
        const tx = await database.get('SELECT * FROM financial_transactions WHERE request_id = ?', [requestId1]);
        assert.ok(tx, 'expected invoice transaction to exist');

        // Default view: mobile numbers visible, toggle button inside .no-print offers HIDE MOBILE NUMBERS
        const defaultRes = mockRes();
        await financialController.getInvoiceView(
            { params: { id: tx.id }, query: {}, user: { role: 'Admin', userType: 'staff' } },
            defaultRes
        );
        assert.equal(defaultRes.statusCode, 200);
        assert.match(defaultRes.body, /id="toggle-phones-btn"/);
        assert.match(defaultRes.body, /HIDE MOBILE NUMBERS/);
        assert.match(
            defaultRes.body,
            /<span id="company-mobile-numbers" style="display: inline;">\+20 106 661 5092 \| \+20 106 780 0008<br><\/span>/
        );

        // Query param ?hidePhones=1: pre-hides mobile numbers and shows SHOW MOBILE NUMBERS button label
        const hiddenRes = mockRes();
        await financialController.getInvoiceView(
            { params: { id: tx.id }, query: { hidePhones: '1' }, user: { role: 'Admin', userType: 'staff' } },
            hiddenRes
        );
        assert.equal(hiddenRes.statusCode, 200);
        assert.match(hiddenRes.body, /SHOW MOBILE NUMBERS/);
        assert.match(
            hiddenRes.body,
            /<span id="company-mobile-numbers" style="display: none;">\+20 106 661 5092 \| \+20 106 780 0008<br><\/span>/
        );

        // Direct unit check without options maintains backward compatibility
        const directHtml = generateInvoiceHTML({
            transaction: { invoice_number: 'INV-TEST-001', currency: 'EGP', service_fee: 0, spare_parts_markup: 0 },
            customer: { full_name: 'Test Client', phone: '01000000000' },
            records: [{ item_name: 'Oil Filter', quantity: 1, total_price: 250 }]
        });
        assert.match(directHtml, /display: inline;/);
    });

    test('updates existing invoice to remove GoCar service fee (serviceFee = 0) and hides fee row in viewer', async () => {
        const updInvRes = mockRes();
        await financialController.updateInvoice(
            {
                body: {
                    requestId: requestId1,
                    serviceFee: 0,
                    sparePartsMarkup: 0,
                    taxRate: 0
                }
            },
            updInvRes
        );
        assert.equal(updInvRes.statusCode, 200);
        // requestId1 currently has 1 record of 1500 after previous test -> grandTotal must be 1500 with 0 service fee
        assert.equal(updInvRes.body.data.serviceFee, 0);
        assert.equal(updInvRes.body.data.totalAmountDue, 1500);

        const updatedTx = await database.get('SELECT * FROM financial_transactions WHERE request_id = ?', [requestId1]);
        assert.equal(parseFloat(updatedTx.service_fee), 0);
        assert.equal(parseFloat(updatedTx.spare_parts_markup), 0);
        assert.equal(parseFloat(updatedTx.tax_rate), 0);
        assert.equal(parseFloat(updatedTx.total_amount_due), 1500);

        const viewRes = mockRes();
        await financialController.getInvoiceView(
            { params: { id: updatedTx.id }, query: {}, user: { role: 'Admin', userType: 'staff' } },
            viewRes
        );
        assert.equal(viewRes.statusCode, 200);
        assert.doesNotMatch(viewRes.body, /GoCar Auto Service Fee/);
    });
});
