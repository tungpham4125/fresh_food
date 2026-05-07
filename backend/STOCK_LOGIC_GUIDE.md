# Hướng dẫn Logic Trừ Kho - Hệ Thống Bán Thực Phẩm Sạch

## 1. Tóm Tắt Các Thay Đổi

### ✅ Thay Đổi Trong Model Order
Thêm 2 field mới vào `models/Order.js`:
- **`stockDeducted: Boolean`** - Cờ để track xem đã trừ kho hay chưa (default: false)
- **`stockDeductedAt: Date`** - Thời điểm trừ kho (dùng để audit/debug)

```javascript
stockDeducted: { type: Boolean, default: false },
stockDeductedAt: { type: Date }
```

### ✅ Thay Đổi Trong Controller orderController.js
1. **Import Product model** - để thao tác với sản phẩm
2. **Thêm 2 hàm utility:**
   - `deductStock(order)` - xử lý logic trừ kho an toàn
   - `rollbackStock(deductedProducts)` - khôi phục kho nếu có lỗi
3. **Cập nhật 3 hàm chính:**
   - `addOrderItems()` - trừ kho ngay cho POS orders
   - `updateOrderStatus()` - trừ kho khi đơn online chuyển sang "Đang giao"
   - `markOrderReceived()` - trừ kho khi khách xác nhận nhận hàng

---

## 2. Logic Trừ Kho Chi Tiết

### 📋 Quy Tắc Tổng Quát

| Trường Hợp | Thời Điểm Trừ Kho | Kiểm Tra Stock | Rollback |
|-----------|------------------|----------------|---------|
| POS Order (staff tạo) | Ngay lập tức khi tạo | ✅ Có | ✅ Có (xóa order) |
| Online Order | Khi status → "Đang giao" hoặc "Hoàn thành" | ✅ Có | ✅ Có (cập nhật lại stock) |
| Order bị hủy | ❌ Không trừ | - | - |
| Status thay đổi lần 2+ | ❌ Không trừ lặp | - | - |

---

### 🔹 Vòng Đời POS Order

```
Staff tạo đơn (orderType='POS')
    ↓
addOrderItems() được gọi
    ↓
Kiểm tra stock từng sản phẩm
    ↓
Nếu stock < qty → Báo lỗi, không tạo order
    ↓
Stock đủ → Tạo order, status = "Hoàn thành" ngay
    ↓
deductStock() tự động được gọi
    ↓
Sử dụng MongoDB $inc để trừ stock (atomic/thread-safe)
    ↓
Cập nhật order: stockDeducted = true, stockDeductedAt = now()
    ↓
✅ Hoàn tất, kho đã được trừ
```

**Ví dụ:**
```
POS Order tạo lúc 14:30:45
Sản phẩm A: 50 cái (tạo đơn mua 10)
    → Stock A: 50 - 10 = 40 ✅
Sản phẩm B: 5 cái (tạo đơn mua 10)
    → Báo lỗi: "Sản phẩm B không đủ. Có: 5, Yêu cầu: 10"
    → Đơn không được tạo, Stock B vẫn = 5
```

---

### 🔹 Vòng Đời Online Order

```
Khách hàng tạo đơn online (orderType='Online')
    ↓
addOrderItems() được gọi
    ↓
Tạo order với status = "Chờ xử lý"
    ↓
❌ KHÔNG trừ kho (vì chưa xác nhận)
    ↓
Admin/Staff cập nhật status → "Đang giao"
    ↓
updateOrderStatus() được gọi
    ↓
Kiểm tra:
- Nếu orderType = 'Online' ✅
- Nếu stockDeducted = false ✅
- Nếu nextStatus = "Đang giao" hoặc "Hoàn thành" ✅
    ↓
Thực hiện deductStock()
    ↓
✅ Stock trừ, stockDeducted = true
```

**Hoặc Khách tự xác nhận nhận hàng:**

```
Status: "Đang giao"
    ↓
Khách call markOrderReceived()
    ↓
Nếu chưa trừ kho (stockDeducted = false)
    ↓
deductStock() được gọi
    ↓
✅ Stock trừ, status → "Hoàn thành"
```

---

## 3. Hàm `deductStock()` - Chi Tiết Hoạt Động

### Thuật Toán:

```javascript
deductStock(order)
    ↓
[Bước 1] Kiểm tra nếu stockDeducted === true → Bỏ qua (đã trừ rồi)
    ↓
[Bước 2] Chuẩn bị dữ liệu:
    - Lặp qua từng orderItem
    - Lấy product từ DB
    - Kiểm tra product có tồn tại
    - Kiểm tra stock ≥ qty yêu cầu
    → Nếu lỗi → Return error, không trừ
    ↓
[Bước 3] Thực hiện trừ kho (atomic update):
    - Sử dụng Product.findByIdAndUpdate()
    - Dùng $inc operator để trừ: { $inc: { stock: -qty } }
    - MongoDB đảm bảo atomic (không race condition)
    ↓
[Bước 4] Cập nhật Order:
    - Set stockDeducted = true
    - Set stockDeductedAt = new Date()
    ↓
[Bước 5] Return success + updatedOrder
    ↓
[Lỗi] Nếu bất kỳ bước nào fail → rollbackStock()
    - Cộng lại qty cho tất cả sản phẩm đã trừ
    - Return error message
```

### Code:

```javascript
const deductStock = async (order) => {
    // ✅ Kiểm tra đã trừ rồi?
    if (order.stockDeducted) {
        return { success: true, message: 'Kho hang da duoc tru truoc do' };
    }

    const deductedProducts = []; // Track để rollback
    const productsToDeduct = [];

    try {
        // ✅ Chuẩn bị & kiểm tra stock
        for (const item of order.orderItems) {
            if (!item.product) continue;

            const product = await Product.findById(item.product);
            if (!product) {
                return { success: false, error: `San pham khong ton tai` };
            }

            const qty = toSafeNumber(item.qty);
            if (qty <= 0) continue;

            // 🚨 Kiểm tra stock có đủ
            if (product.stock < qty) {
                return { 
                    success: false, 
                    error: `San pham "${product.name}" khong du. Co: ${product.stock}, Yeu cau: ${qty}` 
                };
            }

            productsToDeduct.push({ productId: item.product, qty });
        }

        // ✅ Thực hiện trừ kho (MongoDB atomic update)
        for (const { productId, qty } of productsToDeduct) {
            const result = await Product.findByIdAndUpdate(
                productId,
                { $inc: { stock: -qty } }, // Trừ ngay trong DB
                { new: true }
            );

            if (!result || result.stock < 0) {
                // 🚨 Lỗi → Rollback ngay
                await rollbackStock(deductedProducts);
                return { success: false, error: `Loi tru kho san pham` };
            }

            deductedProducts.push({ productId, qty, newStock: result.stock });
        }

        // ✅ Cập nhật Order
        const updatedOrder = await Order.findByIdAndUpdate(
            order._id,
            { 
                stockDeducted: true,
                stockDeductedAt: new Date()
            },
            { new: true }
        );

        return { success: true, updatedOrder };

    } catch (error) {
        // 🚨 Lỗi bất ngờ → Rollback
        await rollbackStock(deductedProducts);
        return { success: false, error: `Loi he thong` };
    }
};
```

---

## 4. Hàm `rollbackStock()` - Khôi Phục Kho

Được gọi tự động khi có lỗi trong quá trình trừ kho:

```javascript
const rollbackStock = async (deductedProducts) => {
    try {
        // Cộng lại qty cho các sản phẩm đã trừ
        for (const { productId, qty } of deductedProducts) {
            await Product.findByIdAndUpdate(
                productId,
                { $inc: { stock: qty } }, // Cộng lại
                { new: true }
            );
        }
    } catch (error) {
        console.error('Loi rollback kho:', error.message);
    }
};
```

**Khi nào rollback được gọi:**
- Kiểm tra stock fail
- Update sản phẩm fail
- Cập nhật Order fail
- Lỗi unexpected

---

## 5. Các Trường Hợp Sử Dụng (Use Cases)

### 🎯 Use Case 1: Staff tạo đơn POS tại quầy

**Yêu cầu:** Trừ kho ngay lập tức

**Dòng chảy:**
```
POST /api/orders (orderType='POS')
    ↓
addOrderItems() xử lý
    ↓
if (isPOS) { deductStock() }
    ↓
Nếu fail → Xóa order, báo lỗi
Nếu success → Trả về order + qrCodeUrl
```

**Kiểm tra API:**
```bash
# Tạo POS order - Stock đủ
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "orderType": "POS",
    "orderItems": [
      {"product": "id_A", "name": "Rau sạch", "qty": 10, "price": 25000}
    ],
    "paymentMethod": "Tiền mặt",
    "shippingPrice": 0
  }'
# Response: {"order": {...}, "qrCodeUrl": null, "message": "Tao don POS va tru kho thanh cong"}

# Tạo POS order - Stock không đủ
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "orderType": "POS",
    "orderItems": [
      {"product": "id_B", "name": "Thịt sạch", "qty": 1000, "price": 500000}
    ],
    "paymentMethod": "Tiền mặt",
    "shippingPrice": 0
  }'
# Response: {"message": "San pham \"Thịt sạch\" khong du so luong. Co: 50, Yeu cau: 1000"}
```

---

### 🎯 Use Case 2: Khách hàng tạo đơn online, admin xác nhận giao

**Yêu cầu:** Trừ kho khi admin chuyển sang "Đang giao"

**Dòng chảy:**
```
1. POST /api/orders (orderType='Online', status='Chờ xử lý')
   → KHÔNG trừ kho
   
2. PUT /api/orders/:id (status='Đang giao')
   → updateOrderStatus() xử lý
   → Nếu shouldDeductStock = true → deductStock()
   → Trừ kho thành công
   
3. Nếu lỗi: "San pham khong du"
   → Order vẫn ở "Chờ xử lý"
   → Admin sửa số lượng rồi thử lại
```

**Kiểm tra API:**
```bash
# Tạo đơn online
curl -X POST http://localhost:5000/api/orders \
  -H "Authorization: Bearer <token>" \
  -d '{
    "orderType": "Online",
    "orderItems": [{"product": "id_A", "qty": 5, "price": 25000}],
    "shippingAddress": {...},
    "paymentMethod": "COD",
    "shippingPrice": 30000
  }'
# Response: {"order": {"status": "Chờ xử lý", "stockDeducted": false}, "message": "..."}

# Admin xác nhận giao
curl -X PUT http://localhost:5000/api/orders/:orderId \
  -H "Content-Type: application/json" \
  -d '{"status": "Đang giao"}'
# Response: {"order": {"status": "Đang giao", "stockDeducted": true}, "message": "Tru kho: 5 san pham"}
```

---

### 🎯 Use Case 3: Khách tự xác nhận nhận hàng

**Yêu cầu:** Trừ kho nếu chưa trừ

**Dòng chảy:**
```
Order ở status "Đang giao", chưa trừ kho (vì admin chưa chuyển)
    ↓
Khách call markOrderReceived()
    ↓
if (orderType='Online' && !stockDeducted) { deductStock() }
    ↓
Trừ kho, status → "Hoàn thành"
```

**Kiểm tra API:**
```bash
curl -X PUT http://localhost:5000/api/orders/:orderId/received \
  -H "Authorization: Bearer <token>"
# Response: {"order": {..., "stockDeducted": true}, "message": "Xac nhan nhan hang thanh cong"}
```

---

### 🎯 Use Case 4: Order bị hủy

**Yêu cầu:** Không trừ kho

**Dòng chảy:**
```
Admin cập nhật status → "Đã hủy"
    ↓
updateOrderStatus() kiểm tra:
  - nextStatus = "Đã hủy" → shouldDeductStock = false
    ↓
❌ Không gọi deductStock()
    ↓
Order bị hủy, stock vẫn giữ nguyên ✅
```

---

### 🎯 Use Case 5: Cập nhật status nhiều lần

**Yêu cầu:** Chỉ trừ kho đúng 1 lần

**Dòng chảy:**
```
Admin cập nhật: "Chờ xử lý" → "Đang giao"
    ↓
deductStock() gọi lần 1
    ↓
stockDeducted = true ✅
    ↓
Admin cập nhật: "Đang giao" → "Hoàn thành"
    ↓
updateOrderStatus() kiểm tra:
  - stockDeducted = true → shouldDeductStock = false
    ↓
❌ Không gọi deductStock() lần 2
    ↓
✅ Stock chỉ bị trừ 1 lần
```

---

## 6. Các Trường Hợp Lỗi & Xử Lý

| Lỗi | Nguyên Nhân | Xử Lý |
|-----|-----------|------|
| "San pham X khong ton tai" | Product ID sai hoặc xóa | ❌ Không tạo/cập nhật order, Rollback |
| "San pham X khong du. Co: Y, Yeu cau: Z" | Stock < qty | ❌ Không tạo/cập nhật order, Rollback |
| "Loi khi tru kho" | DB error trong atomic update | ❌ Rollback, Báo lỗi |
| "Loi he thong" | Unexpected error | ❌ Rollback, Log error |

---

## 7. Chú Ý Bảo Mật & Hiệu Suất

### ✅ MongoDB Atomic Update
- Sử dụng `$inc` operator để trừ stock
- Đảm bảo **thread-safe** không race condition
- Dù có 10 orders gọi cùng lúc vẫn ok

```javascript
// ✅ An toàn (atomic)
await Product.findByIdAndUpdate(
    productId,
    { $inc: { stock: -qty } },
    { new: true }
);

// ❌ Không an toàn (race condition)
const product = await Product.findById(productId);
product.stock -= qty;
await product.save();
```

### ✅ Rollback Tự Động
- Nếu có lỗi ở sản phẩm thứ 3 trong 5 sản phẩm
- Sản phẩm 1, 2 sẽ được rollback
- Không lại tồn kho nhầm lẫn

### ✅ Cờ `stockDeducted`
- Tránh trừ kho lặp lại
- Cho phép update status nhiều lần
- Dễ dàng debug (xem khi nào đã trừ)

---

## 8. Các Thông Tin Cần Kiểm Tra Sau Sửa

### Database Queries
```javascript
// 1. Kiểm tra Order đã thêm field mới
db.orders.findOne({}, { stockDeducted: 1, stockDeductedAt: 1 })

// 2. Kiểm tra Stock sản phẩm
db.products.find({}, { name: 1, stock: 1 }).limit(5)

// 3. Kiểm tra Order đã trừ kho
db.orders.find({ stockDeducted: true }).count()
```

### Log & Debugging
```javascript
// Thêm vào orderController.js để debug
console.log('=== DEDUCT STOCK ===');
console.log('Order ID:', order._id);
console.log('Stock Deducted:', order.stockDeducted);
console.log('Items to deduct:', productsToDeduct);
console.log('Rollback needed:', deductedProducts.length > 0);
```

---

## 9. Kiểm Tra Toàn Diện (Checklist)

- [ ] Model Order: Có field `stockDeducted` và `stockDeductedAt`
- [ ] Controller: Import `Product` model
- [ ] Controller: Có hàm `deductStock()` và `rollbackStock()`
- [ ] `addOrderItems()`: POS orders tự động trừ kho
- [ ] `updateOrderStatus()`: Online orders trừ kho khi → "Đang giao"
- [ ] `markOrderReceived()`: Trừ kho nếu chưa trừ
- [ ] Test: POS order tạo OK, stock trừ ✅
- [ ] Test: POS order stock fail, order không tạo ✅
- [ ] Test: Online order không trừ kho khi tạo ✅
- [ ] Test: Online order trừ kho khi status → "Đang giao" ✅
- [ ] Test: Cập nhật status 2 lần, stock chỉ trừ 1 lần ✅
- [ ] Test: Rollback hoạt động khi có lỗi ✅

---

## 10. Mở Rộng & Cải Thiện Tương Lai

### Ý tưởng:
1. **Cấp phôi/nhập kho**: Tạo API để cộng lại stock khi nhập kho
2. **Báo cáo tồn kho**: Report sản phẩm sắp hết
3. **Cảnh báo stock**: Notify admin khi stock < threshold
4. **Audit log**: Track tất cả thay đổi stock (ai, khi nào, lý do)
5. **Webhook**: Gọi hệ thống thứ 3 khi stock thay đổi
6. **Reservation**: Giữ kho trong 30 phút khi tạo đơn (không bán trùng)

---

**Cập nhật lần cuối: 2026-05-07**
