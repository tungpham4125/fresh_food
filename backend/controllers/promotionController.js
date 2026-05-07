const Promotion = require('../models/Promotion');

const isExpired = (promo) => promo?.expiryDate && new Date() > new Date(promo.expiryDate);

const getPromotions = async (req, res) => {
    try {
        const promotions = await Promotion.find({}).sort({ createdAt: -1 });
        res.json(promotions);
    } catch (error) {
        res.status(500).json({ message: 'Lá»—i server' });
    }
};

const getPublicPromotions = async (req, res) => {
    try {
        const promotions = await Promotion.find({ isActive: true }).sort({ createdAt: -1 });
        res.json(promotions.filter(promo => !isExpired(promo)));
    } catch (error) {
        res.status(500).json({ message: 'Lá»—i server' });
    }
};

const createPromotion = async (req, res) => {
    try {
        const { code, discountPercentage, discountAmount, minPurchase, expiryDate } = req.body;
        const normalizedCode = String(code || '').trim().toUpperCase();
        const exists = await Promotion.findOne({ code: normalizedCode });
        if (exists) return res.status(400).json({ message: 'MÃ£ nÃ y Ä‘Ã£ tá»“n táº¡i' });

        const promo = new Promotion({
            code: normalizedCode,
            discountPercentage,
            discountAmount,
            minPurchase,
            expiryDate
        });
        const savedPromo = await promo.save();
        res.status(201).json(savedPromo);
    } catch (error) {
        res.status(500).json({ message: 'Lá»—i táº¡o mÃ£' });
    }
};

const applyPromotion = async (req, res) => {
    try {
        const normalizedCode = String(req.body.code || '').trim().toUpperCase();
        const orderValue = Number(req.body.orderValue || 0);
        const promo = await Promotion.findOne({ code: normalizedCode, isActive: true });
        
        if (!promo) return res.status(404).json({ message: 'MÃ£ khÃ´ng tá»“n táº¡i hoáº·c Ä‘Ã£ háº¿t háº¡n' });
        if (isExpired(promo)) return res.status(400).json({ message: 'MÃ£ Ä‘Ã£ háº¿t háº¡n' });
        if (orderValue < promo.minPurchase) return res.status(400).json({ message: `ÄÆ¡n tá»‘i thiá»ƒu pháº£i tá»« ${promo.minPurchase}Ä‘` });

        res.json({
            message: 'Ãp dá»¥ng mÃ£ thÃ nh cÃ´ng',
            discountPercentage: promo.discountPercentage,
            discountAmount: promo.discountAmount
        });
    } catch (error) {
        res.status(500).json({ message: 'Lá»—i server' });
    }
};

const updatePromotion = async (req, res) => {
    try {
        const { code, discountPercentage, discountAmount, minPurchase, expiryDate, isActive } = req.body;
        const promo = await Promotion.findById(req.params.id);
        if (!promo) return res.status(404).json({ message: 'MÃ£ khÃ´ng tá»“n táº¡i' });

        const normalizedCode = String(code || promo.code || '').trim().toUpperCase();
        
        if (normalizedCode && normalizedCode !== promo.code) {
            const exists = await Promotion.findOne({ code: normalizedCode });
            if (exists) return res.status(400).json({ message: 'MÃ£ nÃ y Ä‘Ã£ cÃ³ ngÆ°á»i sá»­ dá»¥ng' });
        }

        promo.code = normalizedCode;
        promo.discountPercentage = discountPercentage !== undefined ? discountPercentage : promo.discountPercentage;
        promo.discountAmount = discountAmount !== undefined ? discountAmount : promo.discountAmount;
        promo.minPurchase = minPurchase !== undefined ? minPurchase : promo.minPurchase;
        promo.expiryDate = expiryDate || promo.expiryDate;
        if (isActive !== undefined) promo.isActive = isActive;
        
        const updatedPromo = await promo.save();
        res.json(updatedPromo);
    } catch (error) {
        res.status(500).json({ message: 'Lá»—i khi cáº­p nháº­t mÃ£' });
    }
};

const deletePromotion = async (req, res) => {
    try {
        const promo = await Promotion.findById(req.params.id);
        if (!promo) return res.status(404).json({ message: 'MÃ£ khÃ´ng tá»“n táº¡i' });
        await promo.deleteOne();
        res.json({ message: 'ÄÃ£ xÃ³a mÃ£ voucher' });
    } catch (error) {
        res.status(500).json({ message: 'Lá»—i khi xÃ³a mÃ£' });
    }
};

module.exports = { getPromotions, getPublicPromotions, createPromotion, applyPromotion, updatePromotion, deletePromotion };
