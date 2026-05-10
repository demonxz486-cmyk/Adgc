const express = require('express');
const { Telegraf } = require('telegraf');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const BOT_TOKEN = process.env.BOT_TOKEN;
const bot = new Telegraf(BOT_TOKEN);

// --- ВНУТРИИГРОВАЯ БАЗА ДАННЫХ (In-Memory) ---
const db = {
    users: {},
    global: {
        tonWallet: 'UQ...ADMiN_WAllet',
        totalTon: 0,
        marketCommission: 0.025,
        startTime: Date.now()
    },
    stocks: Array.from({ length: 50 }, (_, i) => ({
        id: i + 1,
        name: `Корпорация ${['LukOil', 'GazProm', 'RosNeft', 'Shell', 'BP'][i % 5]} #${i + 1}`,
        baseCost: (i + 1) * 2500,
        baseIncome: (i + 1) * 5,
        unlockWeek: Math.floor(i / 5) // Каждую неделю открываются новые 5
    })),
    skins: [
        { id: 'gold', name: 'GOOD', price: 4, currency: 'TON', rarity: 'GOLD', color: 'from-yellow-400 to-yellow-600', limit: 15 },
        { id: 'arab', name: 'ARABIK', price: 2, currency: 'TON', rarity: 'ARABIK', color: 'from-green-500 to-green-700', limit: 15 },
        { id: 'glad', name: 'GLADIATOR', price: 1, currency: 'TON', rarity: 'GLADIATOR', color: 'from-red-500 to-red-800', limit: 20 },
        ...Array.from({ length: 10 }, (_, i) => ({ id: `common_${i}`, name: `Скин #${i+4}`, price: 500000 + (i*100000), currency: 'OIL', rarity: 'COMMON', color: 'from-slate-500 to-slate-700' }))
    ]
};

const ADMIN_ID = process.env.ADMIN_ID ? parseInt(process.env.ADMIN_ID) : 0;

function initUser(id, username) {
    if (!db.users[id]) {
        db.users[id] = {
            id, username,
            oil: 0, totalOil: 0, energy: 100, maxEnergy: 100,
            tapLvl: 1, energyLvl: 1, regenLvl: 1,
            autoclicker: false, boost: false,
            stocks: {}, // { stockId: level }
            skins: ['default'], currentSkin: 'default',
            referrals: [], inviter: null,
            refRewards: [], wallet: null, isBanned: false,
            lastSync: Date.now()
        };
    }
    return db.users[id];
}

// --- API ENDPOINTS ---
app.post('/api/sync', (req, res) => {
    const { id, username } = req.body;
    const user = initUser(id, username);
    if (user.isBanned) return res.status(403).json({ error: 'Banned' });

    const now = Date.now();
    const dt = Math.floor((now - user.lastSync) / 1000);
    
    // Энергия
    const regenRate = user.regenLvl;
    user.energy = Math.min(user.maxEnergy, user.energy + (dt * regenRate));

    // Доход от акций
    let income = 0;
    Object.entries(user.stocks).forEach(([sid, lvl]) => {
        const stock = db.stocks.find(s => s.id == sid);
        if (stock) income += stock.baseIncome * lvl;
    });

    // Оффлайн доход (Автокликер + Акции)
    if (dt > 0) {
        const passive = income * dt;
        const auto = user.autoclicker ? (user.tapLvl * (user.boost ? 10 : 1) * 0.5 * dt) : 0;
        user.oil += (passive + auto);
        user.totalOil += (passive + auto);
    }

    user.lastSync = now;
    res.json({ user, income, global: db.global, stocks: db.stocks, skins: db.skins });
});

app.post('/api/tap', (req, res) => {
    const { id, count } = req.body;
    const user = db.users[id];
    if (!user || user.energy < count) return res.status(400).json({ error: 'Low energy' });

    const power = user.tapLvl * (user.boost ? 10 : 1);
    const gained = count * power;
    
    user.energy -= count;
    user.oil += gained;
    user.totalOil += gained;

    if (user.inviter && db.users[user.inviter]) {
        db.users[user.inviter].oil += gained * 0.1;
    }

    res.json({ oil: user.oil, energy: user.energy });
});

app.post('/api/buy_case', (req, res) => {
    const { id } = req.body;
    const user = db.users[id];
    const cost = 50000;
    if (user.oil < cost) return res.json({ success: false });
    
    user.oil -= cost;
    const rand = Math.random();
    let prize = { type: 'OIL', val: 100000 };
    if (rand > 0.98) prize = { type: 'SKIN', val: 'gold' };
    else if (rand > 0.8) prize = { type: 'OIL', val: 250000 };

    if (prize.type === 'OIL') user.oil += prize.val;
    else user.skins.push(prize.val);

    res.json({ success: true, prize });
});

// --- ADMIN API ---
app.post('/api/admin/action', (req, res) => {
    const { adminId, targetId, action, value } = req.body;
    if (adminId !== ADMIN_ID) return res.status(403).send('Unauthorized');
    
    const target = db.users[targetId];
    if (!target) return res.status(404).send('Not found');

    if (action === 'ban') target.isBanned = true;
    if (action === 'unban') target.isBanned = false;
    if (action === 'addOil') target.oil += parseInt(value);
    if (action === 'setWallet') db.global.tonWallet = value;

    res.json({ success: true });
});

// --- BOT LOGIC ---
bot.start((ctx) => {
    const refId = ctx.startPayload ? parseInt(ctx.startPayload.replace('ref_', '')) : null;
    const user = initUser(ctx.from.id, ctx.from.username);

    if (refId && refId !== ctx.from.id && !user.inviter) {
        user.inviter = refId;
        const inviter = db.users[refId];
        if (inviter) {
            inviter.referrals.push(ctx.from.id);
            inviter.oil += 15000;
            bot.telegram.sendMessage(refId, `🔔 Новый реферал! +15,000 нефти за @${ctx.from.username}`);
        }
    }

    ctx.reply('🛢 Добро пожаловать в CoinFarm! Станm нефтяным магнатом!', {
        reply_markup: { inline_keyboard: [[{ text: '🚀 Играть', web_app: { url: process.env.APP_URL } }]] }
    });
});

bot.catch((err) => console.error('Bot Error:', err));
bot.launch();

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));