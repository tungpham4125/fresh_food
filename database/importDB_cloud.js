/**
 * Import dữ liệu từ file JSON vào MongoDB (dùng URI từ .env)
 */
const mongoose = require('mongoose');
const { ObjectId } = mongoose.Types;
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../backend/.env') });

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/freshfood_db';
const DATA_DIR = path.join(__dirname, 'exported_data');

console.log('🔗 Kết nối tới:', MONGODB_URI.includes('localhost') ? 'localhost' : 'Cloud Database');

function convertIds(doc) {
    const converted = { ...doc };
    if (converted._id && typeof converted._id === 'string' && ObjectId.isValid(converted._id)) {
        converted._id = new ObjectId(converted._id);
    }
    const refFields = ['user', 'product'];
    refFields.forEach(field => {
        if (converted[field] && typeof converted[field] === 'string' && ObjectId.isValid(converted[field])) {
            converted[field] = new ObjectId(converted[field]);
        }
    });
    if (Array.isArray(converted.items)) {
        converted.items = converted.items.map(item => {
            const newItem = { ...item };
            if (newItem.product && typeof newItem.product === 'string' && ObjectId.isValid(newItem.product)) {
                newItem.product = new ObjectId(newItem.product);
            }
            return newItem;
        });
    }
    return converted;
}

async function importDB() {
    try {
        await mongoose.connect(MONGODB_URI);
        console.log('✅ Đã kết nối MongoDB thành công!');

        const db = mongoose.connection.db;

        if (!fs.existsSync(DATA_DIR)) {
            console.error('❌ Thư mục exported_data không tồn tại!');
            process.exit(1);
        }

        const files = fs.readdirSync(DATA_DIR).filter(f => f.endsWith('.json') && !f.startsWith('_'));
        console.log(`📦 Tìm thấy ${files.length} file dữ liệu:`);

        for (const file of files) {
            const collectionName = path.basename(file, '.json');
            const filePath = path.join(DATA_DIR, file);
            const rawData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));

            if (!Array.isArray(rawData) || rawData.length === 0) {
                console.log(`   ⏭️  ${collectionName}: bỏ qua (rỗng)`);
                continue;
            }

            const data = rawData.map(convertIds);

            try {
                await db.collection(collectionName).drop();
                console.log(`   🗑️  ${collectionName}: đã xóa dữ liệu cũ`);
            } catch (e) {
                // Collection chưa tồn tại thì bỏ qua
            }

            await db.collection(collectionName).insertMany(data);
            console.log(`   ✅ ${collectionName}: import ${data.length} documents`);
        }

        console.log('\n🎉 Import thành công! Refresh lại web để thấy sản phẩm.');

    } catch (err) {
        console.error('❌ Lỗi:', err.message);
    } finally {
        await mongoose.disconnect();
        process.exit(0);
    }
}

importDB();
