# 📋 TÓM TẮT SỬA LOGIC TRỪ KHO

## ❌ Vấn Đề Cũ
- Không có logic trừ kho trong code
- Không có field `stockDeducted` để track
- Không kiểm tra stock đủ hay không
- Có thể trừ kho lặp lại

## ✅ Giải Pháp

### 1️⃣ Cập nhật Model: `backend/models/Order.js`
```diff
  status: {...},
  deliveredAt: { type: Date },
+ stockDeducted: { type: Boolean, default: false },
+ stockDeductedAt: { type: Date },
}, { timestamps: true });
```

### 2️⃣ Cập nhật Controller: `backend/controllers/orderController.js`

#### A. Import Product Model
```javascript
const Product = require('../models/Product');
```

#### B. Thêm 2 hàm utility:
- `deductStock(order)` - Trừ kho an toàn
- `rollbackStock(deductedProducts)` - Khôi phục kho nếu lỗi

#### C. Sửa 3 hàm chính:

**`addOrderItems()`** - Tạo đơn
```javascript
if (isPOS) {
  const deductResult = await deductStock(createdOrder);
  if (!deductResult.success) {
    await Order.findByIdAndDelete(createdOrder._id);
    return res.status(400).json({ message: deductResult.error });
  }
  return res.status(201).json({ order: deductResult.updatedOrder, ... });
}
```

**`updateOrderStatus()`** - Cập nhật trạng thái
```javascript
const shouldDeductStock = (
  order.orderType === 'Online' &&
  !order.stockDeducted &&
  (nextStatus === ORDER_STATUS.DELIVERING || nextStatus === ORDER_STATUS.COMPLETED)
);

if (shouldDeductStock) {
  const deductResult = await deductStock(order);
  if (!deductResult.success) {
    return res.status(400).json({ message: deductResult.error });
  }
}
```

**`markOrderReceived()`** - Khách xác nhận nhận hàng
```javascript
if (order.orderType === 'Online' && !order.stockDeducted) {
  const deductResult = await deductStock(order);
  if (!deductResult.success) {
    return res.status(400).json({ message: deductResult.error });
  }
}
```

---

## 🎯 Quy Tắc Trừ Kho

| Trường Hợp | Thời Điểm | Kiểm Tra Stock |
|-----------|----------|----------------|
| **POS Order** | Tạo order ngay | ✅ Có |
| **Online → Đang giao** | Status change | ✅ Có |
| **Online → Hoàn thành** | Status change | ✅ Có |
| **Khách nhận hàng** | markOrderReceived | ✅ Có |
| **Order hủy** | ❌ Không trừ | - |
| **Cập nhật lần 2+** | ❌ Không trừ | - |

---

## 🔧 Hàm `deductStock()` Hoạt Động Thế Nào?

```
1. Kiểm tra stockDeducted === true → Bỏ qua (đã trừ rồi)
2. Kiểm tra từng sản phẩm:
   - Có tồn tại không?
   - Stock ≥ qty yêu cầu?
3. Trừ kho dùng MongoDB $inc (atomic/thread-safe)
4. Nếu lỗi → Rollback tất cả
5. Cập nhật order: stockDeducted = true
6. Return success or error
```

---

## 📝 Ví Dụ

### POS Order
```
Staff tạo: 100 cái rau A (có 200 cái)
→ Stock A: 200 - 100 = 100 ✅
→ Order hoàn tất, kho đã trừ

Staff tạo: 500 cái rau B (chỉ có 50 cái)
→ Lỗi: "Rau B không đủ. Có: 50, Yêu cầu: 500"
→ Order không tạo, kho không thay đổi
```

### Online Order
```
Khách tạo đơn
→ Status: "Chờ xử lý"
→ Stock KHÔNG trừ

Admin xác nhận giao
→ Status: "Đang giao"
→ Stock trừ ngay ✅
→ stockDeducted = true

Admin cập nhật → "Hoàn thành"
→ stockDeducted = true, nên KHÔNG trừ lặp lại ✅
```

---

## 🚀 Test API

### Test POS - Stock đủ
```bash
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "orderType": "POS",
    "orderItems": [
      {"product": "PRODUCT_ID", "name": "Rau", "qty": 10, "price": 25000}
    ],
    "paymentMethod": "Tiền mặt",
    "shippingPrice": 0
  }'
# Response: ✅ {"order": {..., "stockDeducted": true}, ...}
```

### Test POS - Stock không đủ
```bash
curl -X POST http://localhost:5000/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "orderType": "POS",
    "orderItems": [
      {"product": "PRODUCT_ID", "name": "Rau", "qty": 999999, "price": 25000}
    ],
    "paymentMethod": "Tiền mặt",
    "shippingPrice": 0
  }'
# Response: ❌ {"message": "San pham \"Rau\" khong du so luong. Co: X, Yeu cau: 999999"}
```

### Test Online Order - Update Status
```bash
# Tạo đơn online
curl -X POST http://localhost:5000/api/orders \
  -H "Authorization: Bearer TOKEN" \
  -d '{"orderType": "Online", "orderItems": [...], ...}'
# Response: {"order": {..., "stockDeducted": false}, ...}

# Cập nhật status → "Đang giao"
curl -X PUT http://localhost:5000/api/orders/ORDER_ID \
  -H "Content-Type: application/json" \
  -d '{"status": "Đang giao"}'
# Response: ✅ {"order": {..., "stockDeducted": true}, "message": "Tru kho: 10 san pham"}
```

---

## 📂 File Sửa

```
✅ backend/models/Order.js
   - Thêm: stockDeducted, stockDeductedAt

✅ backend/controllers/orderController.js
   - Import: Product
   - Thêm: deductStock(), rollbackStock()
   - Sửa: addOrderItems(), updateOrderStatus(), markOrderReceived()

📖 backend/STOCK_LOGIC_GUIDE.md
   - Chi tiết đầy đủ (file này)
```

---

## 🔐 Bảo Mật

- ✅ Dùng MongoDB atomic update (`$inc`) → không race condition
- ✅ Rollback tự động nếu có lỗi
- ✅ Kiểm tra stock trước khi trừ
- ✅ Cờ `stockDeducted` tránh trừ lặp lại
- ✅ Không thể âm stock (kiểm tra nếu result.stock < 0 thì rollback)

---

## ❓ FAQ

**Q: Sao không trừ kho khi tạo đơn online?**
A: Vì customer có thể hủy hoặc chưa thanh toán. Chỉ trừ kho khi bắc chắc giao được.

**Q: Nếu stock < 0 sao?**
A: Hàm kiểm tra stock trước, nếu không đủ thì báo lỗi, không tạo/cập nhật order.

**Q: Rollback có thất bại không?**
A: Rất hiếm. Nhưng nếu DB down, sẽ log error `console.error('Loi rollback kho:', ...)`.

**Q: Khi nào `stockDeductedAt` được cập nhật?**
A: Khi `deductStock()` thành công, dùng để audit/debug.

**Q: Có transaction không?**
A: Không cần. Dùng atomic update + rollback an toàn hơn transaction.

---

**Sửa xong! 🎉 Hệ thống đã có logic tồn kho chuẩn ecommerce/POS.**
