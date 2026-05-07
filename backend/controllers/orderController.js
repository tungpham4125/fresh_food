const Order = require('../models/Order');
const Promotion = require('../models/Promotion');
const Product = require('../models/Product');

const ORDER_STATUS_ENUM = Order.schema.path('status').enumValues;
const ORDER_STATUS = {
    PENDING: ORDER_STATUS_ENUM[0],
    DELIVERING: ORDER_STATUS_ENUM[1],
    COMPLETED: ORDER_STATUS_ENUM[2],
    CANCELED: ORDER_STATUS_ENUM[3],
    LEGACY_PENDING: ORDER_STATUS_ENUM[4],
    LEGACY_DELIVERING: ORDER_STATUS_ENUM[5],
};

const normalizeStatus = (status) => {
    const s = String(status || '').trim();
    if (!s) return '';
    if (s === ORDER_STATUS.LEGACY_PENDING) return ORDER_STATUS.PENDING;
    if (s === ORDER_STATUS.LEGACY_DELIVERING) return ORDER_STATUS.DELIVERING;
    return s;
};

const isExpiredPromotion = (promo) => promo?.expiryDate && new Date() > new Date(promo.expiryDate);

const toSafeNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
};

const calculateItemsPrice = (orderItems) => {
    return orderItems.reduce((sum, item) => {
        const qty = Math.max(0, toSafeNumber(item.qty));
        const price = Math.max(0, toSafeNumber(item.price));
        return sum + (qty * price);
    }, 0);
};

const normalizeOrderItems = (orderItems) => {
    return orderItems.map(item => ({
        ...item,
        qty: Math.max(0, toSafeNumber(item.qty)),
        price: Math.max(0, toSafeNumber(item.price))
    }));
};

const resolveVoucherDiscount = async (voucherCode, itemsPrice) => {
    const normalizedVoucherCode = String(voucherCode || '').trim().toUpperCase();
    if (!normalizedVoucherCode) {
        return { voucherCode: '', discountAmount: 0 };
    }

    const promo = await Promotion.findOne({ code: normalizedVoucherCode, isActive: true });
    if (!promo) {
        return { error: 'Ma voucher khong hop le' };
    }
    if (isExpiredPromotion(promo)) {
        return { error: 'Ma voucher da het han' };
    }
    if (itemsPrice < promo.minPurchase) {
        return { error: `Don toi thieu phai tu ${promo.minPurchase}d` };
    }

    let discountAmount = 0;
    if (promo.discountPercentage > 0) {
        discountAmount = Math.round(itemsPrice * promo.discountPercentage / 100);
    } else if (promo.discountAmount > 0) {
        discountAmount = toSafeNumber(promo.discountAmount);
    }

    return { voucherCode: normalizedVoucherCode, discountAmount };
};

/**
 * Hàm trừ kho - xử lý logic chuẩn cho ecommerce/POS
 * 
 * Logic:
 * - Kiểm tra nếu đã trừ (stockDeducted === true) thì bỏ qua (tránh trừ lặp lại)
 * - Kiểm tra từng sản phẩm có tồn kho đủ không
 * - Sử dụng atomic update ($inc) để trừ kho (thread-safe)
 * - Cập nhật cờ stockDeducted = true sau khi thành công
 * 
 * @param {Object} order - Đối tượng Order từ database
 * @returns {Object} { success: boolean, error?: string, updatedOrder?: Object }
 */
const deductStock = async (order) => {
    // Bước 1: Kiểm tra nếu đã trừ kho rồi, bỏ qua
    if (order.stockDeducted) {
        return { success: true, message: 'Kho hang da duoc tru truoc do' };
    }

    const deductedProducts = []; // Track sản phẩm đã trừ để rollback nếu cần
    const productsToDeduct = [];

    try {
        // Bước 2: Chuẩn bị dữ liệu và kiểm tra stock đủ không
        for (const item of order.orderItems) {
            if (!item.product) continue; // Bỏ qua nếu không có product ID

            const product = await Product.findById(item.product);
            if (!product) {
                return { 
                    success: false, 
                    error: `San pham ${item.name} khong ton tai trong he thong` 
                };
            }

            const qty = toSafeNumber(item.qty);
            if (qty <= 0) continue; // Bỏ qua nếu qty <= 0

            // Kiểm tra stock có đủ không
            if (product.stock < qty) {
                return { 
                    success: false, 
                    error: `San pham "${product.name}" khong du so luong. Co: ${product.stock}, Yeu cau: ${qty}` 
                };
            }

            productsToDeduct.push({ productId: item.product, qty });
        }

        // Bước 3: Thực hiện trừ kho bằng atomic update (MongoDB $inc operator)
        // Điều này đảm bảo không xảy ra race condition
        for (const { productId, qty } of productsToDeduct) {
            const result = await Product.findByIdAndUpdate(
                productId,
                { $inc: { stock: -qty } }, // Trừ qty từ stock
                { new: true } // Trả về document sau khi update
            );

            if (!result || result.stock < 0) {
                // Nếu update thất bại hoặc stock âm, rollback ngay
                await rollbackStock(deductedProducts);
                return { 
                    success: false, 
                    error: `Loi khi tru kho san pham ${result?.name || 'unknown'}. Vui long thu lai` 
                };
            }

            deductedProducts.push({ productId, qty, newStock: result.stock });
        }

        // Bước 4: Cập nhật order - đánh dấu đã trừ kho
        const updatedOrder = await Order.findByIdAndUpdate(
            order._id,
            { 
                stockDeducted: true,
                stockDeductedAt: new Date()
            },
            { new: true }
        );

        return { 
            success: true, 
            updatedOrder,
            message: `Tru kho thanh cong: ${deductedProducts.length} san pham`
        };

    } catch (error) {
        // Rollback nếu có lỗi
        await rollbackStock(deductedProducts);
        return { 
            success: false, 
            error: `Loi he thong khi tru kho: ${error.message}` 
        };
    }
};

/**
 * Hàm rollback kho - khôi phục số lượng sản phẩm nếu có lỗi
 * @param {Array} deductedProducts - Danh sách sản phẩm đã trừ
 */
const rollbackStock = async (deductedProducts) => {
    try {
        for (const { productId, qty } of deductedProducts) {
            await Product.findByIdAndUpdate(
                productId,
                { $inc: { stock: qty } }, // Cộng lại qty vào stock
                { new: true }
            );
        }
    } catch (error) {
        console.error('Loi rollback kho:', error.message);
    }
};

// Create new order (Online or POS)
const addOrderItems = async (req, res) => {
    const { orderItems, shippingAddress, paymentMethod, shippingPrice, orderType, voucherCode } = req.body;

    if (!orderItems || orderItems.length === 0) {
        return res.status(400).json({ message: 'Khong co san pham nao trong don hang' });
    }

    try {
        const isPOS = orderType === 'POS';
        const normalizedOrderItems = normalizeOrderItems(orderItems);
        const itemsPrice = calculateItemsPrice(normalizedOrderItems);
        const normalizedShippingPrice = Math.max(0, toSafeNumber(shippingPrice));
        const voucherResult = await resolveVoucherDiscount(voucherCode, itemsPrice);

        if (voucherResult.error) {
            return res.status(400).json({ message: voucherResult.error });
        }

        const discountAmount = voucherResult.discountAmount;
        const normalizedVoucherCode = voucherResult.voucherCode;
        const totalPrice = Math.max(0, itemsPrice + normalizedShippingPrice - discountAmount);

        const order = new Order({
            user: req.user ? req.user.id : null,
            orderItems: normalizedOrderItems,
            shippingAddress,
            paymentMethod,
            itemsPrice,
            shippingPrice: normalizedShippingPrice,
            totalPrice,
            discountAmount,
            voucherCode: normalizedVoucherCode,
            orderType: orderType || 'Online',
            status: isPOS ? ORDER_STATUS.COMPLETED : ORDER_STATUS.PENDING,
            isPaid: isPOS ? true : false,
            paidAt: isPOS ? Date.now() : undefined,
            stockDeducted: false // Chưa trừ kho
        });

        let qrCodeUrl = null;
        if (paymentMethod === 'Chuyến khoản QR') {
            const bankId = '970415';
            const accountNo = '1133668899';
            const accountName = 'FRESHFOOD';
            qrCodeUrl = `https://img.vietqr.io/image/${bankId}-${accountNo}-print.png?amount=${totalPrice}&addInfo=Thanh toan don hang ${order._id}&accountName=${accountName}`;
        }

        const createdOrder = await order.save();

        // LOGIC TRỪ KHO: Nếu là đơn POS (hoàn thành ngay) => trừ kho lập tức
        if (isPOS) {
            const deductResult = await deductStock(createdOrder);
            if (!deductResult.success) {
                // Nếu trừ kho thất bại => xóa order vừa tạo (rollback)
                await Order.findByIdAndDelete(createdOrder._id);
                return res.status(400).json({ message: deductResult.error });
            }
            // Trừ kho thành công => trả về order đã cập nhật stockDeducted
            return res.status(201).json({ 
                order: deductResult.updatedOrder, 
                qrCodeUrl,
                message: 'Tao don POS va tru kho thanh cong'
            });
        }

        // Đơn Online: chưa trừ kho (sẽ trừ khi chuyển sang "Đang giao" hoặc "Hoàn thành")
        res.status(201).json({ 
            order: createdOrder, 
            qrCodeUrl,
            message: 'Tao don hang thanh cong. Kho hang se duoc tru khi don duoc giao'
        });
    } catch (error) {
        res.status(500).json({ message: 'Loi tao don hang' });
    }
};

// Get order by ID
const getOrderById = async (req, res) => {
    try {
        const order = await Order.findById(req.params.id).populate('user', 'username fullName');
        if (order) {
            res.json(order);
        } else {
            res.status(404).json({ message: 'Khong tim thay don hang' });
        }
    } catch (error) {
        res.status(500).json({ message: 'Loi lay thong tin don hang' });
    }
};

// Update order status (Admin/Staff)
const updateOrderStatus = async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) {
            return res.status(404).json({ message: 'Khong tim thay don hang' });
        }

        const nextStatus = normalizeStatus(req.body.status || order.status);
        order.status = nextStatus || order.status;

        // Cập nhật trạng thái thanh toán nếu cần
        if (req.body.isPaid) {
            order.isPaid = true;
            order.paidAt = Date.now();
        }
        if (order.status === ORDER_STATUS.COMPLETED && !order.isPaid) {
            order.isPaid = true;
            order.paidAt = Date.now();
        }

        // Lưu order trước (để có order mới nhất)
        await order.save();

        // LOGIC TRỪ KHO: Tự động trừ kho khi đơn online chuyển sang "Đang giao" hoặc "Hoàn thành"
        // Chỉ áp dụng cho đơn Online, POS đã trừ kho lúc tạo
        const shouldDeductStock = (
            order.orderType === 'Online' && // Chỉ đơn online
            !order.stockDeducted && // Chưa trừ kho
            (nextStatus === ORDER_STATUS.DELIVERING || nextStatus === ORDER_STATUS.COMPLETED) // Chuyển sang "Đang giao" hoặc "Hoàn thành"
        );

        let message = 'Cap nhat trang thai don hang thanh cong';

        if (shouldDeductStock) {
            // Lấy lại order mới nhất và trừ kho
            const freshOrder = await Order.findById(order._id);
            const deductResult = await deductStock(freshOrder);
            if (!deductResult.success) {
                return res.status(400).json({ message: deductResult.error });
            }
            message = `Cap nhat trang thai thanh cong. Tru kho: ${freshOrder.orderItems.reduce((sum, item) => sum + item.qty, 0)} san pham`;
            const updatedOrder = await Order.findById(order._id); // Lấy order mới nhất sau khi trừ kho
            return res.json({ order: updatedOrder, message });
        }

        const updatedOrder = await Order.findById(order._id);
        res.json({ order: updatedOrder, message });
    } catch (error) {
        res.status(500).json({ message: 'Loi cap nhat don hang' });
    }
};

// User confirms order received -> completed
const markOrderReceived = async (req, res) => {
    try {
        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ message: 'Khong tim thay don hang' });

        if (!order.user || String(order.user) !== String(req.user.id)) {
            return res.status(403).json({ message: 'Khong co quyen cap nhat don hang nay' });
        }

        if (normalizeStatus(order.status) === ORDER_STATUS.CANCELED) {
            return res.status(400).json({ message: 'Don da huy, khong the xac nhan nhan hang' });
        }

        // LOGIC TRỪ KHO: Trừ kho nếu chưa trừ (đơn Online có thể chưa được admin chuyển sang "Đang giao")
        if (order.orderType === 'Online' && !order.stockDeducted) {
            const deductResult = await deductStock(order);
            if (!deductResult.success) {
                return res.status(400).json({ message: deductResult.error });
            }
        }

        order.status = ORDER_STATUS.COMPLETED;
        if (!order.isPaid) {
            order.isPaid = true;
            order.paidAt = Date.now();
        }

        const updated = await order.save();
        res.json({ 
            order: updated,
            message: 'Xac nhan nhan hang thanh cong'
        });
    } catch (error) {
        res.status(500).json({ message: 'Loi cap nhat trang thai nhan hang' });
    }
};

// Get logged in user orders
const getMyOrders = async (req, res) => {
    try {
        const orders = await Order.find({ user: req.user.id }).sort({ createdAt: -1 });
        res.json(orders);
    } catch (error) {
        res.status(500).json({ message: 'Loi he thong' });
    }
};

// Get all orders (Admin/Staff)
const getOrders = async (req, res) => {
    try {
        const orders = await Order.find({}).populate('user', 'id fullName').sort({ createdAt: -1 });
        res.json(orders);
    } catch (error) {
        res.status(500).json({ message: 'Loi lay danh sach don' });
    }
};

module.exports = { addOrderItems, getOrderById, updateOrderStatus, markOrderReceived, getMyOrders, getOrders };
