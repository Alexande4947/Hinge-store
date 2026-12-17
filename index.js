const TelegramBot = require('node-telegram-bot-api');
const { createClient } = require('@supabase/supabase-js');

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// Хранилище для тех, кто сейчас вводит ID для привязки
const awaitingLink = {};

// /start
bot.onText(/\/start/, (msg) => {
  bot.sendMessage(msg.chat.id, 'Hinge · Магазин\n\nВведи ID или @username, куда зачислять покупки.', {
    reply_markup: {
      inline_keyboard: [
        [{ text: '⭐ Баланс', callback_data: 'balance' }, { text: '🛒 Магазин', callback_data: 'shop' }],
        [{ text: '🎁 Мои подарки', callback_data: 'mypresents' }]
      ]
    }
  });
});

// Привязка по ID / @username (просто текстом)
bot.on('message', async (msg) => {
  if (!msg.text || msg.text.startsWith('/')) return;

  // Если пользователь ввел ID/username для привязки
  if (!awaitingLink[msg.chat.id]) {
    // Проверяем, есть ли уже привязанный аккаунт
    const { data: existing } = await supabase
      .from('users')
      .select('id, username')
      .eq('telegram_id', msg.chat.id)
      .single();

    if (existing) return; // уже привязан, игнорируем текст

    awaitingLink[msg.chat.id] = true;
  }

  const query = msg.text.trim();
  const cleanQuery = query.startsWith('@') ? query.slice(1) : query;

  const { data: user } = await supabase
    .from('users')
    .select('id, username')
    .or(`id.eq.${query},username.eq.${cleanQuery}`)
    .single();

  if (!user) {
    return bot.sendMessage(msg.chat.id, '❌ Пользователь не найден. Попробуй ещё раз.');
  }

  await supabase.from('users').update({ telegram_id: msg.chat.id }).eq('id', user.id);
  delete awaitingLink[msg.chat.id];

  bot.sendMessage(msg.chat.id, `✅ Аккаунт @${user.username || user.id} привязан!`);
});

// Обработка кнопок
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const userId = query.from.id;

  // Баланс
  if (query.data === 'balance') {
    const { data: user } = await supabase.from('users').select('stars').eq('telegram_id', userId).single();
    if (!user) return bot.answerCallbackQuery(query.id, { text: 'Сначала привяжи аккаунт', show_alert: true });
    return bot.answerCallbackQuery(query.id, { text: `⭐ Баланс: ${user.stars ?? 0}`, show_alert: true });
  }

  // Магазин
  if (query.data === 'shop') {
    const { data: gifts } = await supabase.from('gifts').select('*');
    if (!gifts || gifts.length === 0) return bot.answerCallbackQuery(query.id, { text: 'Магазин пуст', show_alert: true });

    const keyboard = gifts.map(g => ([{ text: `${g.name} — ⭐${g.price}`, callback_data: `buy_${g.id}` }]));
    return bot.sendMessage(chatId, '🛒 Магазин Hinge:', { reply_markup: { inline_keyboard: keyboard } });
  }

  // Мои подарки
  if (query.data === 'mypresents') {
    const { data: user } = await supabase.from('users').select('inventory').eq('telegram_id', userId).single();
    if (!user) return bot.answerCallbackQuery(query.id, { text: 'Сначала привяжи аккаунт', show_alert: true });
    const inv = user.inventory || [];
    if (inv.length === 0) return bot.answerCallbackQuery(query.id, { text: 'Подарков пока нет', show_alert: true });

    const { data: gifts } = await supabase.from('gifts').select('name').in('id', inv);
    const names = gifts.map(g => g.name).join(', ');
    return bot.sendMessage(chatId, `🎁 Твои подарки: ${names}`);
  }

  // Покупка
  if (query.data.startsWith('buy_')) {
    const giftId = query.data.replace('buy_', '');
    const { data: user } = await supabase.from('users').select('*').eq('telegram_id', userId).single();
    if (!user) return bot.answerCallbackQuery(query.id, { text: 'Сначала привяжи аккаунт', show_alert: true });

    const { data: gift } = await supabase.from('gifts').select('*').eq('id', giftId).single();
    if (!gift) return bot.answerCallbackQuery(query.id, { text: 'Подарок не найден', show_alert: true });

    if ((user.stars ?? 0) < gift.price) {
      return bot.answerCallbackQuery(query.id, { text: 'Недостаточно звёзд', show_alert: true });
    }

    await supabase.from('users').update({ stars: user.stars - gift.price }).eq('id', user.id);
    const inv = user.inventory || [];
    inv.push(gift.id);
    await supabase.from('users').update({ inventory: inv }).eq('id', user.id);

    return bot.answerCallbackQuery(query.id, { text: `✅ Куплено: ${gift.name}`, show_alert: true });
  }
});

console.log('Бот Hinge запущен!');
