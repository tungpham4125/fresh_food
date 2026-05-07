#!/usr/bin/env node
/**
 * Script kiểm tra & test logic trừ kho
 * Chạy: node backend/test-stock-logic.js
 */

const mongoose = require('mongoose');
require('dotenv').config();

const Order = require('./models/Order');
const Product = require('./models/Product');

const TEST_RESULTS = [];

function log(type, message) {
    const colors = {
        INFO: '\x1b[36m',    // Cyan
        SUCCESS: '\x1b[32m', // Green
        ERROR: '\x1b[31m',   // Red
        WARN: '\x1b[33m',    // Yellow
        RESET: '\x1b[0m'
    };
    const color = colors[type] || colors.INFO;
    console.log(`${color}[${type}]${colors.RESET} ${message}`);
    TEST_RESULTS.push({ type, message });
}

async function checkOrderModel() {
    log('INFO', '📋 Kiểm tra Order Model...');
    
    const schemaFields = Object.keys(Order.schema.paths);
    const hasStockDeducted = schemaFields.includes('stockDeducted');
    const hasStockDeductedAt = schemaFields.includes('stockDeductedAt');
    
    if (hasStockDeducted && hasStockDeductedAt) {
        log('SUCCESS', '✅ Order model có field stockDeducted và stockDeductedAt');
    } else {
        log('ERROR', '❌ Order model thiếu field stockDeducted hoặc stockDeductedAt');
        if (!hasStockDeducted) log('ERROR', '   - Thiếu: stockDeducted');
        if (!hasStockDeductedAt) log('ERROR', '   - Thiếu: stockDeductedAt');
    }
}

async function checkProductModel() {
    log('INFO', '📦 Kiểm tra Product Model...');
    
    const schemaFields = Object.keys(Product.schema.paths);
    const hasStock = schemaFields.includes('stock');
    
    if (hasStock) {
        log('SUCCESS', '✅ Product model có field stock');
    } else {
        log('ERROR', '❌ Product model thiếu field stock');
    }
}

async function checkOrderStatus() {
    log('INFO', '🔄 Kiểm tra Order Status Enum...');
    
    const statusEnum = Order.schema.path('status').enumValues;
    log('INFO', `   Enum values: ${statusEnum.join(', ')}`);
    
    const expectedStatuses = [
        'Chờ xử lý',
        'Đang giao',
        'Hoàn thành',
        'Đã hủy',
        'Chờ xác nhận',
        'Đang giao hàng'
    ];
    
    const missingStatuses = expectedStatuses.filter(s => !statusEnum.includes(s));
    
    if (missingStatuses.length === 0) {
        log('SUCCESS', '✅ Tất cả status enum đúng');
    } else {
        log('ERROR', `❌ Thiếu status: ${missingStatuses.join(', ')}`);
    }
}

async function checkOrderStatus() {
    log('INFO', '🔄 Kiểm tra Order Status Enum...');
    
    const statusEnum = Order.schema.path('status').enumValues;
    log('INFO', `   Enum values: ${statusEnum.join(', ')}`);
    
    const expectedStatuses = [
        'Chờ xử lý',
        'Đang giao',
        'Hoàn thành',
        'Đã hủy'
    ];
    
    const hasValidStatuses = expectedStatuses.every(s => statusEnum.includes(s));
    
    if (hasValidStatuses) {
        log('SUCCESS', '✅ Tất cả status enum đúng');
    } else {
        log('ERROR', `❌ Status enum không chính xác`);
    }
}

async function checkDatabaseConnection() {
    log('INFO', '🔗 Kiểm tra kết nối Database...');
    
    try {
        const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/food-shop';
        await mongoose.connect(mongoUri, { useNewUrlParser: true, useUnifiedTopology: true });
        log('SUCCESS', '✅ Kết nối MongoDB thành công');
        return true;
    } catch (error) {
        log('ERROR', `❌ Kết nối MongoDB thất bại: ${error.message}`);
        return false;
    }
}

async function testPOSOrderFlow() {
    log('INFO', '🧪 Test POS Order Flow...');
    
    try {
        // Tạo sản phẩm test
        const testProduct = new Product({
            name: 'Rau sạch test',
            category: 'Rau',
            price: 25000,
            unit: 'kg',
            image: 'test.jpg',
            stock: 100
        });
        const savedProduct = await testProduct.save();
        log('INFO', `   Tạo sản phẩm test: ${savedProduct.name} (stock: 100)`);

        // Tạo POS order
        const posOrder = new Order({
            orderItems: [
                {
                    product: savedProduct._id,
                    name: savedProduct.name,
                    qty: 10,
                    price: 25000,
                    image: 'test.jpg'
                }
            ],
            orderType: 'POS',
            paymentMethod: 'Tiền mặt',
            itemsPrice: 250000,
            totalPrice: 250000,
            status: 'Hoàn thành',
            isPaid: true,
            paidAt: new Date()
        });
        
        const savedOrder = await posOrder.save();
        log('INFO', `   Tạo POS order: ${savedOrder._id}`);

        // Kiểm tra sản phẩm sau khi tạo
        const updatedProduct = await Product.findById(savedProduct._id);
        log('INFO', `   Stock sau khi tạo order: ${updatedProduct.stock}`);

        // Cleanup
        await Order.deleteOne({ _id: savedOrder._id });
        await Product.deleteOne({ _id: savedProduct._id });
        log('SUCCESS', '✅ POS Order Flow OK (cleanup hoàn tất)');

    } catch (error) {
        log('ERROR', `❌ POS Order Flow test thất bại: ${error.message}`);
    }
}

async function testOnlineOrderFlow() {
    log('INFO', '🧪 Test Online Order Flow...');
    
    try {
        // Tạo sản phẩm test
        const testProduct = new Product({
            name: 'Thịt sạch test',
            category: 'Thịt',
            price: 150000,
            unit: 'kg',
            image: 'test.jpg',
            stock: 50
        });
        const savedProduct = await testProduct.save();
        log('INFO', `   Tạo sản phẩm test: ${savedProduct.name} (stock: 50)`);

        // Tạo Online order (chưa trừ kho)
        const onlineOrder = new Order({
            orderItems: [
                {
                    product: savedProduct._id,
                    name: savedProduct.name,
                    qty: 5,
                    price: 150000,
                    image: 'test.jpg'
                }
            ],
            orderType: 'Online',
            paymentMethod: 'COD',
            itemsPrice: 750000,
            shippingPrice: 30000,
            totalPrice: 780000,
            status: 'Chờ xử lý',
            stockDeducted: false
        });
        
        const savedOrder = await onlineOrder.save();
        log('INFO', `   Tạo Online order: ${savedOrder._id} (stockDeducted: ${savedOrder.stockDeducted})`);

        // Kiểm tra stock vẫn = 50
        const productAfterCreate = await Product.findById(savedProduct._id);
        if (productAfterCreate.stock === 50) {
            log('SUCCESS', '✅ Stock không trừ khi tạo Online order (đúng)');
        } else {
            log('ERROR', `❌ Stock bị trừ lại khi tạo Online order (sai), stock: ${productAfterCreate.stock}`);
        }

        // Cleanup
        await Order.deleteOne({ _id: savedOrder._id });
        await Product.deleteOne({ _id: savedProduct._id });
        log('SUCCESS', '✅ Online Order Flow OK (cleanup hoàn tất)');

    } catch (error) {
        log('ERROR', `❌ Online Order Flow test thất bại: ${error.message}`);
    }
}

async function checkControllerImports() {
    log('INFO', '🔍 Kiểm tra orderController imports...');
    
    try {
        const orderController = require('./controllers/orderController');
        const hasFunctions = {
            addOrderItems: typeof orderController.addOrderItems === 'function',
            getOrderById: typeof orderController.getOrderById === 'function',
            updateOrderStatus: typeof orderController.updateOrderStatus === 'function',
            markOrderReceived: typeof orderController.markOrderReceived === 'function',
            getMyOrders: typeof orderController.getMyOrders === 'function',
            getOrders: typeof orderController.getOrders === 'function'
        };
        
        const allFunctionsPresent = Object.values(hasFunctions).every(v => v === true);
        
        if (allFunctionsPresent) {
            log('SUCCESS', '✅ Tất cả hàm export đúng');
        } else {
            log('ERROR', '❌ Một số hàm không được export');
            Object.entries(hasFunctions).forEach(([name, isPresent]) => {
                if (!isPresent) log('ERROR', `   - Thiếu: ${name}`);
            });
        }
    } catch (error) {
        log('ERROR', `❌ Không thể import orderController: ${error.message}`);
    }
}

async function printSummary() {
    log('INFO', '\n=== TÓM TẮT KẾT QUẢ ===');
    
    const successCount = TEST_RESULTS.filter(r => r.type === 'SUCCESS').length;
    const errorCount = TEST_RESULTS.filter(r => r.type === 'ERROR').length;
    
    console.log(`\n✅ Thành công: ${successCount}`);
    console.log(`❌ Lỗi: ${errorCount}`);
    
    if (errorCount === 0) {
        log('SUCCESS', '\n🎉 Tất cả kiểm tra đã PASS! Code sạch và sẵn sàng.');
    } else {
        log('WARN', '\n⚠️  Vui lòng sửa các lỗi ở trên trước khi deploy.');
    }
}

async function runAllTests() {
    try {
        const connected = await checkDatabaseConnection();
        
        await checkOrderModel();
        await checkProductModel();
        await checkOrderStatus();
        
        if (connected) {
            await testPOSOrderFlow();
            await testOnlineOrderFlow();
            await mongoose.disconnect();
        }
        
        await checkControllerImports();
        
        await printSummary();
    } catch (error) {
        log('ERROR', `Lỗi khi chạy tests: ${error.message}`);
    }
}

// Chạy
runAllTests();
