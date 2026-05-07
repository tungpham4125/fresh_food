# 📡 API Testing Guide - Logic Trừ Kho

## 🚀 Cách Chạy Test

```bash
# Terminal 1: Chạy backend
cd backend
npm install (nếu chưa install)
node server.js

# Terminal 2: Chạy test
cd backend
node test-stock-logic.js
```

---

## 🧪 Test Manual bằng Postman/curl

### 📌 Chuẩn Bị

1. **Lấy Product ID có sẵn:**
   ```bash
   curl http://localhost:5000/api/products | jq '.[0]._id'
   # Hoặc vào MongoDB Compass, chọn db > products, copy _id của 1 sản phẩm
   ```

2. **Kiểm tra stock hiện tại:**
   ```bash
   curl http://localhost:5000/api/products | jq '.[] | {name, stock}'
   ```

---

## ✅ Test Case 1: Tạo POS Order - Stock Đủ

**Mục đích:** Kiểm tra trừ kho ngay khi tạo POS order

**API:** `POST /api/orders`

**Request:**
```bash
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "orderType": "POS",
    "orderItems": [
      {
        "product": "PRODUCT_ID_1",
        "name": "Rau sạch A",
        "qty": 5,
        "price": 25000,
        "image": "rau-a.jpg"
      }
    ],
    "paymentMethod": "Tiền mặt",
    "shippingPrice": 0
  }'
```

**Expected Response:**
```json
{
  "order": {
    "_id": "...",
    "orderType": "POS",
    "status": "Hoàn thành",
    "stockDeducted": true,
    "stockDeductedAt": "2026-05-07T10:30:45.123Z",
    "orderItems": [...]
  },
  "message": "Tao don POS va tru kho thanh cong"
}
```

**Kiểm tra kết quả:**
```bash
# Trước khi tạo order
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_1") | {name, stock}'
# Output: stock = 100

# Sau khi tạo POS order (qty: 5)
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_1") | {name, stock}'
# Output: stock = 95 ✅
```

---

## ❌ Test Case 2: Tạo POS Order - Stock Không Đủ

**Mục đích:** Kiểm tra báo lỗi khi stock không đủ

**API:** `POST /api/orders`

**Request:**
```bash
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "orderType": "POS",
    "orderItems": [
      {
        "product": "PRODUCT_ID_1",
        "name": "Rau sạch A",
        "qty": 999999,
        "price": 25000,
        "image": "rau-a.jpg"
      }
    ],
    "paymentMethod": "Tiền mặt",
    "shippingPrice": 0
  }'
```

**Expected Response:**
```json
{
  "message": "San pham \"Rau sạch A\" khong du so luong. Co: 95, Yeu cau: 999999"
}
```

**Kiểm tra kết quả:**
```bash
# Stock phải vẫn = 95 (không bị trừ)
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_1") | {name, stock}'
# Output: stock = 95 ✅
```

---

## ✅ Test Case 3: Tạo Online Order - Không Trừ Kho

**Mục đích:** Kiểm tra không trừ kho khi tạo đơn Online

**API:** `POST /api/orders`

**Request (cần token):**
```bash
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -d '{
    "orderType": "Online",
    "orderItems": [
      {
        "product": "PRODUCT_ID_2",
        "name": "Thịt sạch B",
        "qty": 3,
        "price": 150000,
        "image": "thit-b.jpg"
      }
    ],
    "shippingAddress": {
      "fullName": "Nguyễn Văn A",
      "phone": "0901234567",
      "address": "123 Đường ABC, TP HCM"
    },
    "paymentMethod": "COD",
    "shippingPrice": 30000
  }'
```

**Expected Response:**
```json
{
  "order": {
    "_id": "...",
    "orderType": "Online",
    "status": "Chờ xử lý",
    "stockDeducted": false,
    "orderItems": [...]
  },
  "message": "Tao don hang thanh cong. Kho hang se duoc tru khi don duoc giao"
}
```

**Kiểm tra kết quả:**
```bash
# Trước khi tạo order
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_2") | {name, stock}'
# Output: stock = 100

# Sau khi tạo Online order (qty: 3)
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_2") | {name, stock}'
# Output: stock = 100 ✅ (không trừ)
```

---

## ✅ Test Case 4: Cập nhật Status Online Order → "Đang giao" (Trừ Kho)

**Mục đích:** Kiểm tra trừ kho khi cập nhật status

**API:** `PUT /api/orders/:orderId`

**Lấy Order ID từ Test Case 3, sau đó:**

```bash
ORDER_ID="123456789..."

curl -X PUT http://localhost:5000/api/orders/$ORDER_ID \
  -H "Content-Type: application/json" \
  -d '{
    "status": "Đang giao"
  }'
```

**Expected Response:**
```json
{
  "order": {
    "_id": "...",
    "status": "Đang giao",
    "stockDeducted": true,
    "stockDeductedAt": "2026-05-07T10:45:30.456Z",
    "orderItems": [...]
  },
  "message": "Cap nhat trang thai thanh cong. Tru kho: 3 san pham"
}
```

**Kiểm tra kết quả:**
```bash
# Stock phải bị trừ 3 (100 - 3 = 97)
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_2") | {name, stock}'
# Output: stock = 97 ✅
```

---

## ✅ Test Case 5: Cập nhật Lần 2 - Không Trừ Lặp

**Mục đích:** Kiểm tra không trừ kho khi cập nhật status lần 2

**API:** `PUT /api/orders/:orderId`

**Sử dụng Order ID từ Test Case 4, cập nhật tiếp:**

```bash
ORDER_ID="123456789..."

curl -X PUT http://localhost:5000/api/orders/$ORDER_ID \
  -H "Content-Type: application/json" \
  -d '{
    "status": "Hoàn thành"
  }'
```

**Expected Response:**
```json
{
  "order": {
    "_id": "...",
    "status": "Hoàn thành",
    "stockDeducted": true, // Vẫn true
    "stockDeductedAt": "2026-05-07T10:45:30.456Z", // Vẫn thời điểm cũ
    "orderItems": [...]
  },
  "message": "Cap nhat trang thai don hang thanh cong"
}
```

**Kiểm tra kết quả:**
```bash
# Stock phải vẫn = 97 (không trừ lần 2)
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_2") | {name, stock}'
# Output: stock = 97 ✅ (không đổi)
```

---

## ✅ Test Case 6: Khách Xác Nhận Nhận Hàng (markOrderReceived)

**Mục đích:** Kiểm tra trừ kho khi khách tự xác nhận nhận hàng

**Chuẩn bị:** Tạo 1 Online order mới mà admin CHƯA chuyển sang "Đang giao"

```bash
# Tạo order mới
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -d '{
    "orderType": "Online",
    "orderItems": [
      {
        "product": "PRODUCT_ID_3",
        "name": "Cá sạch C",
        "qty": 2,
        "price": 200000
      }
    ],
    "shippingAddress": {...},
    "paymentMethod": "COD",
    "shippingPrice": 30000
  }'
# Lấy _id từ response
```

**API:** `PUT /api/orders/:orderId/received` (khách xác nhận nhận hàng)

```bash
ORDER_ID="..."

curl -X PUT http://localhost:5000/api/orders/$ORDER_ID/received \
  -H "Authorization: Bearer YOUR_TOKEN"
```

**Expected Response:**
```json
{
  "order": {
    "_id": "...",
    "status": "Hoàn thành",
    "stockDeducted": true,
    "stockDeductedAt": "2026-05-07T10:50:00.000Z",
    "orderItems": [...]
  },
  "message": "Xac nhan nhan hang thanh cong"
}
```

**Kiểm tra kết quả:**
```bash
# Stock phải bị trừ 2 (100 - 2 = 98)
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_3") | {name, stock}'
# Output: stock = 98 ✅
```

---

## ✅ Test Case 7: Order Bị Hủy - Không Trừ Kho

**Mục đích:** Kiểm tra không trừ kho khi order bị hủy

**Chuẩn bị:** Tạo 1 Online order mới

```bash
# Tạo order mới
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -d '{
    "orderType": "Online",
    "orderItems": [
      {
        "product": "PRODUCT_ID_4",
        "name": "Trứng sạch D",
        "qty": 10,
        "price": 5000
      }
    ],
    "shippingAddress": {...},
    "paymentMethod": "COD",
    "shippingPrice": 30000
  }'
# Lấy _id từ response
```

**API:** `PUT /api/orders/:orderId` (admin hủy đơn)

```bash
ORDER_ID="..."

curl -X PUT http://localhost:5000/api/orders/$ORDER_ID \
  -H "Content-Type: application/json" \
  -d '{
    "status": "Đã hủy"
  }'
```

**Expected Response:**
```json
{
  "order": {
    "_id": "...",
    "status": "Đã hủy",
    "stockDeducted": false, // Không trừ
    "orderItems": [...]
  },
  "message": "Cap nhat trang thai don hang thanh cong"
}
```

**Kiểm tra kết quả:**
```bash
# Stock phải vẫn = 100 (không trừ)
curl http://localhost:5000/api/products | jq '.[] | select(._id=="PRODUCT_ID_4") | {name, stock}'
# Output: stock = 100 ✅
```

---

## 🔍 Kiểm Tra Database Trực Tiếp

### Sử dụng MongoDB Shell:

```bash
# Mở MongoDB
mongosh mongodb://localhost:27017

# Chọn database
use food-shop

# Xem tất cả products
db.products.find({}, {name: 1, stock: 1})

# Xem 1 product cụ thể
db.products.findOne({_id: ObjectId("...")}, {name: 1, stock: 1})

# Xem orders có stockDeducted = true
db.orders.find({stockDeducted: true}, {_id: 1, orderType: 1, status: 1, stockDeducted: 1})

# Xem orders có stockDeducted = false
db.orders.find({stockDeducted: false}, {_id: 1, orderType: 1, status: 1, stockDeducted: 1})
```

### Sử dụng MongoDB Compass:
1. Connect tới MongoDB
2. Database: `food-shop`
3. Collections:
   - `products` → Xem field `stock`
   - `orders` → Xem field `stockDeducted`, `stockDeductedAt`

---

## 📊 Kiểm Tra Debug Log

**Thêm log vào orderController.js để debug:**

```javascript
// Trong hàm deductStock()
console.log('=== DEDUCT STOCK ===');
console.log('Order ID:', order._id);
console.log('Order Type:', order.orderType);
console.log('Stock Deducted:', order.stockDeducted);
console.log('Items count:', order.orderItems.length);
console.log('---');
```

Hoặc tại thời điểm trừ kho:

```javascript
// Trong addOrderItems()
if (isPOS) {
    console.log('[POS ORDER] Gọi deductStock()...');
    const deductResult = await deductStock(createdOrder);
    console.log('[POS ORDER] Result:', deductResult);
}

// Trong updateOrderStatus()
if (shouldDeductStock) {
    console.log('[ONLINE ORDER] Gọi deductStock()...');
    const deductResult = await deductStock(freshOrder);
    console.log('[ONLINE ORDER] Result:', deductResult);
}
```

---

## 🧠 Troubleshooting

### ❌ Lỗi: "San pham ... khong ton tai"
- **Nguyên nhân:** Product ID sai hoặc sản phẩm đã bị xóa
- **Giải pháp:** Kiểm tra Product ID, lấy từ `/api/products`

### ❌ Lỗi: "San pham ... khong du so luong"
- **Nguyên nhân:** Stock không đủ
- **Giải pháp:** 
  - Kiểm tra stock hiện tại: `/api/products`
  - Tăng stock hoặc giảm qty

### ❌ Stock vẫn không trừ
- **Nguyên nhân:** 
  - Order type = 'Online' nhưng admin không cập nhật status
  - Status không phải 'Đang giao' hoặc 'Hoàn thành'
- **Giải pháp:** 
  - Cập nhật status → 'Đang giao' bằng `updateOrderStatus`
  - Hoặc khách tự xác nhận bằng `markOrderReceived`

### ❌ Stock trừ nhiều lần
- **Nguyên nhân:** stockDeducted = false (lỗi DB)
- **Giải pháp:** 
  - Kiểm tra order: `db.orders.findOne({_id: ...}, {stockDeducted: 1})`
  - Nếu false, cập nhật: `db.orders.updateOne({_id: ...}, {$set: {stockDeducted: true}})`

---

## ✅ Checklist Test Hoàn Tất

- [ ] Test Case 1: POS order stock đủ ✅
- [ ] Test Case 2: POS order stock không đủ ✅
- [ ] Test Case 3: Online order không trừ kho ✅
- [ ] Test Case 4: Cập nhật status → trừ kho ✅
- [ ] Test Case 5: Cập nhật lần 2 → không trừ ✅
- [ ] Test Case 6: Khách xác nhận → trừ kho ✅
- [ ] Test Case 7: Order hủy → không trừ ✅
- [ ] Database check: Verify field `stockDeducted` ✅
- [ ] Database check: Verify stock values ✅

---

**Sau khi PASS hết test → Sẵn sàng deploy! 🚀**
