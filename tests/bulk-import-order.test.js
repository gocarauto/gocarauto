import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import database from '../database/db.js';
import serviceItemController from '../controllers/serviceItemController.js';
import serviceRecordController from '../controllers/serviceRecordController.js';
import serviceRequestController from '../controllers/serviceRequestController.js';

function mockRes() {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
    return res;
}

describe('Bulk Import & Service Record Ordering', () => {
    const createdItemIds = [];
    let clientId;
    let vehicleId;
    let requestId;

    before(async () => {
        await database.connect();

        const clientRes = await database.run(
            "INSERT INTO clients (full_name, phone) VALUES ('Bulk Order Test Client', '01099998888')"
        );
        clientId = clientRes.id;

        const vehicleRes = await database.run(
            "INSERT INTO vehicles (client_id, client_name, make, model, year) VALUES (?, 'Bulk Order Test Client', 'Hyundai', 'Elantra', 2021)",
            [clientId]
        );
        vehicleId = vehicleRes.id;

        const reqRes = await database.run(
            "INSERT INTO service_requests (client_id, vehicle_id, client_name, vehicle_info, status) VALUES (?, ?, 'Bulk Order Test Client', 'Hyundai Elantra 2021', 'Open')",
            [clientId, vehicleId]
        );
        requestId = reqRes.id;

        // Pre-seed two catalog items so they have LOWER service_items.id than newly created items
        const old1 = await database.run(
            "INSERT INTO service_items (item_name, item_name_ar, category, sale_price) VALUES ('Test_Order_Mech_Labor', 'Test_Order_Mech_Labor', 'Service', 2200)"
        );
        const old2 = await database.run(
            "INSERT INTO service_items (item_name, item_name_ar, category, sale_price) VALUES ('Test_Order_Spark_Plugs', 'Test_Order_Spark_Plugs', 'Service', 800)"
        );
        createdItemIds.push(old1.id, old2.id);
    });

    after(async () => {
        if (requestId) {
            await database.run('DELETE FROM service_records WHERE request_id = ?', [requestId]);
            await database.run('DELETE FROM service_requests WHERE id = ?', [requestId]);
        }
        if (vehicleId) {
            await database.run('DELETE FROM vehicles WHERE id = ?', [vehicleId]);
        }
        if (clientId) {
            await database.run('DELETE FROM clients WHERE id = ?', [clientId]);
        }
        for (const id of createdItemIds) {
            await database.run('DELETE FROM service_items WHERE id = ?', [id]);
        }
        await database.close();
    });

    test('preserves exact parsed/insertion order when catalog has pre-existing items with lower IDs', async () => {
        const parsedOrder = [
            { itemName: 'Test_Order_New_Bodywork', itemNameAr: 'Test_Order_New_Bodywork', unitPrice: 2800, quantity: 1 },
            { itemName: 'Test_Order_New_Master_Cyl', itemNameAr: 'Test_Order_New_Master_Cyl', unitPrice: 3000, quantity: 1 },
            { itemName: 'Test_Order_Spark_Plugs', itemNameAr: 'Test_Order_Spark_Plugs', unitPrice: 800, quantity: 1 },
            { itemName: 'Test_Order_New_Chemical_Wash', itemNameAr: 'Test_Order_New_Chemical_Wash', unitPrice: 1800, quantity: 1 },
            { itemName: 'Test_Order_Mech_Labor', itemNameAr: 'Test_Order_Mech_Labor', unitPrice: 2200, quantity: 1 }
        ];

        const ensureRes = mockRes();
        await serviceItemController.bulkCreateOrEnsure({ body: { items: parsedOrder } }, ensureRes);
        assert.equal(ensureRes.statusCode, 200);
        assert.equal(ensureRes.body.success, true);

        const ensuredItems = ensureRes.body.data;
        assert.deepEqual(
            ensuredItems.map(i => i.itemName),
            parsedOrder.map(i => i.itemName)
        );

        // Track newly created item IDs for cleanup
        for (const item of ensuredItems) {
            if (!createdItemIds.includes(item.itemId)) {
                createdItemIds.push(item.itemId);
            }
        }

        const existingUser = await database.get('SELECT id FROM users LIMIT 1');
        const bulkRes = mockRes();
        await serviceRecordController.bulkCreateRecords(
            { body: { requestId, items: ensuredItems }, user: { id: existingUser ? existingUser.id : null } },
            bulkRes
        );
        assert.equal(bulkRes.statusCode, 201);
        assert.equal(bulkRes.body.success, true);

        const getReqRes = mockRes();
        await serviceRequestController.getRequestById({ params: { id: requestId } }, getReqRes);
        assert.equal(getReqRes.statusCode, 200);
        assert.equal(getReqRes.body.success, true);

        const returnedNames = getReqRes.body.data.records.map(r => r.item_name);
        assert.deepEqual(
            returnedNames,
            parsedOrder.map(i => i.itemName),
            'getRequestById must return records in exact parsed/insertion order, not item_id order'
        );

        const getAllRes = mockRes();
        await serviceRecordController.getAllRecords({ query: { requestId } }, getAllRes);
        assert.equal(getAllRes.statusCode, 200);
        assert.deepEqual(
            getAllRes.body.data.map(r => r.item_name),
            parsedOrder.map(i => i.itemName),
            'getAllRecords must preserve insertion order for records on the same service_date'
        );
    });

    test('database._sanitizeParams converts undefined to null for mysql2 compatibility', () => {
        assert.deepEqual(
            database._sanitizeParams([1, undefined, 'notes', null, 0]),
            [1, null, 'notes', null, 0]
        );
    });
});
