const express = require('express');
const cors = require('cors');
const path = require('path');
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname)); // Serves index.html automatically!

const PORT = 3000;

// ==========================================
// 🔐 SECURITY: API KEY MIDDLEWARE
// ==========================================
const VALID_API_KEY = "panda_secret_key_2026";

function requireApiKey(req, res, next) {
    const providedKey = req.headers['x-api-key'];
    if (!providedKey || providedKey !== VALID_API_KEY) {
        console.log(`   ❌ [Security Block] Unauthorized API Key attempt: "${providedKey || 'None'}"`);
        return res.status(401).json({ error: "Unauthorized: Invalid or missing x-api-key header" });
    }
    next();
}

// ==========================================
// 1. SINGLETON: Gateway Connector
// ==========================================
class PaymentGatewayConnector {
    constructor() {
        if (PaymentGatewayConnector.instance) return PaymentGatewayConnector.instance;
        this.gatewayName = "PandaGateway-v1 (Secured)";
        PaymentGatewayConnector.instance = this;
    }
    static getInstance() {
        if (!PaymentGatewayConnector.instance) new PaymentGatewayConnector();
        return PaymentGatewayConnector.instance;
    }
    charge(amount) { return true; }
    issueRefund(amount) { return true; }
}

// ==========================================
// 2. DECORATOR: Price Engine
// ==========================================
class PriceComponent { getPrice() {} }
class BasePrice extends PriceComponent {
    constructor(amount) { super(); this.amount = amount; }
    getPrice() { return this.amount; }
}
class PromoDecorator extends PriceComponent {
    constructor(wrapped, pct) { super(); this.wrapped = wrapped; this.pct = pct; }
    getPrice() { return this.wrapped.getPrice() * (1 - this.pct / 100); }
}
class SurchargeDecorator extends PriceComponent {
    constructor(wrapped, fee) { super(); this.wrapped = wrapped; this.fee = fee; }
    getPrice() { return this.wrapped.getPrice() + this.fee; }
}

// ==========================================
// 3. STRATEGY & FACTORY: Payments
// ==========================================
class Payment { pay(amount) {} refund(amount) {} }
class CreditCardPayment extends Payment {
    constructor() { super(); this.gateway = PaymentGatewayConnector.getInstance(); }
    pay(amount) { 
        console.log(`   💳 [Strategy: Credit Card] Authorizing $${amount.toFixed(2)} via ${this.gateway.gatewayName}...`);
        return this.gateway.charge(amount); 
    }
    refund(amount) { return this.gateway.issueRefund(amount); }
}
class WalletPayment extends Payment {
    constructor(balance = 50.00) { super(); this.balance = balance; }
    pay(amount) {
        console.log(`   📱 [Strategy: Wallet] Checking balance ($${this.balance.toFixed(2)} available)...`);
        return this.balance >= amount;
    }
    refund(amount) { return true; }
}
class PaymentFactory {
    static createPayment(type, options = {}) {
        if (type === "CREDIT_CARD") return new CreditCardPayment();
        if (type === "WALLET") return new WalletPayment(options.walletBalance);
        if (type === "COD") return { pay: () => true, refund: () => true };
        throw new Error("Invalid payment strategy");
    }
}

// ==========================================
// 4. OBSERVER: Notifications
// ==========================================
class CustomerNotifier { update(order) { console.log(`   📱 [Customer Notifier] Order #${order.id} status is now: ${order.status}`); } }
class RestaurantNotifier { update(order) { if (order.status === "PAID") console.log(`   🍳 [Restaurant Notifier] Order #${order.id} PAID! Kitchen prep started.`); } }
class RiderNotifier { update(order) { if (order.status === "PAID") console.log(`   🛵 [Rider Notifier] Order #${order.id} ready for pickup assignment.`); } }

const ordersDB = new Map();

// ==========================================
// 5. PROTECTED REST API ENDPOINTS
// ==========================================

// Serve Web UI
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

// UC1 & UC2: Place Order (Protected)
app.post('/api/order', requireApiKey, (req, res) => {
    const { itemId, basePrice, promoCode, rainSurcharge } = req.body;
    console.log(`\n--- 🟢 NEW ORDER REQUEST (Authorized via API Key) ---`);
    
    let priceEngine = new BasePrice(basePrice);
    if (promoCode === "SAVE10") priceEngine = new PromoDecorator(priceEngine, 10);
    if (rainSurcharge) priceEngine = new SurchargeDecorator(priceEngine, 3.50);
    
    const finalAmount = priceEngine.getPrice();
    const orderId = "FP-" + Math.floor(1000 + Math.random() * 9000);
    
    const order = {
        id: orderId,
        itemId,
        basePrice,
        totalAmount: finalAmount,
        status: "REQUESTED",
        observers: [new CustomerNotifier(), new RestaurantNotifier(), new RiderNotifier()]
    };
    
    ordersDB.set(orderId, order);
    console.log(`   💰 [Decorator Pattern] Base: $${basePrice} -> Final Fare: $${finalAmount.toFixed(2)}`);
    
    res.status(201).json({ message: "Order created successfully", orderId, totalAmount: finalAmount, status: order.status });
});

// UC1: Process Payment (Protected)
app.post('/api/pay', requireApiKey, (req, res) => {
    const { orderId, paymentMethod, walletBalance } = req.body;
    const order = ordersDB.get(orderId);
    
    if (!order) return res.status(404).json({ error: "Order not found" });
    console.log(`\n--- 🔵 PROCESSING PAYMENT FOR #${orderId} ---`);
    
    const strategy = PaymentFactory.createPayment(paymentMethod, { walletBalance });
    const success = strategy.pay(order.totalAmount);
    
    order.status = success ? "PAID" : "FAILED";
    
    console.log(`   📢 [Observer Pattern] Broadcasting state change to subscribers:`);
    order.observers.forEach(obs => obs.update(order));
    
    if (success) {
        res.status(200).json({ message: "Payment successful", orderId, status: order.status });
    } else {
        res.status(400).json({ error: "Payment failed - Insufficient funds", orderId, status: order.status });
    }
});

// UC4: Cancel & Refund (Protected)
app.post('/api/cancel', requireApiKey, (req, res) => {
    const { orderId } = req.body;
    const order = ordersDB.get(orderId);
    if (!order) return res.status(404).json({ error: "Order not found" });
    
    console.log(`\n--- 🔴 CANCELLING ORDER #${orderId} ---`);
    order.status = "CANCELLED_REFUNDED";
    order.observers.forEach(obs => obs.update(order));
    
    res.status(200).json({ message: "Order cancelled and refunded", orderId, status: order.status });
});

app.listen(PORT, () => {
    console.log(`\n====================================================================`);
    console.log(`🚀 Foodpanda Full-Stack System running on http://localhost:${PORT}`);
    console.log(`🔑 Security Enforcement: x-api-key header required`);
    console.log(`====================================================================\n`);
});