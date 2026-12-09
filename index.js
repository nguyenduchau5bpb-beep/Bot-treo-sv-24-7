'use strict';

/* ═══════════════════════════════════════════════════════════════════════
 *  🎧 TREO VOICE 24/7 — v8 "BOSS EDITION"
 *
 *  🎧 VOICE   : treo nhiều phòng (mỗi TOKEN_n = 1 bot), tự chữa lành, tự khôi phục
 *  🎛️ MENU    : /menu — bảng điều khiển có menu chọn mục + nút bấm + cài đặt bằng menu
 *  🛡️ XỬ PHẠT : kick · ban · unban · timeout · warn (có lưu) · purge · lock · slowmode
 *  🧰 QUẢN LÝ : role · nick · say · announce · setup (log / chào mừng / auto-role)
 *  🤖 AUTOMOD : bật AutoMod gốc của Discord (spam, link mời, mention, từ khoá)
 *  🔒 QUYỀN   : chỉ Admin / Chủ server dùng được — người khác bấm bị bot chửi thẳng mặt
 *  👑 CHỦ BOT : listtreo · servers · broadcast · log · restart (toàn cục)
 *  💾 LƯU TRỮ : ghi dữ liệu vào 1 kênh Discord riêng tư → restart / redeploy vẫn còn
 *  🌐 WEB     : dashboard đẹp ở "/" + /api/status, giữ Render free luôn thức
 *
 *  ENV:  TOKEN_1 (bắt buộc) · TOKEN_2..25 (bot phụ) · DATA_CHANNEL_ID (khuyên dùng)
 *        AUTO_JOIN · OWNER_IDS · DASHBOARD_KEY · ENABLE_MEMBERS=1 (chào mừng/auto-role)
 *        (Render tự có PORT, RENDER_EXTERNAL_URL)
 * ═══════════════════════════════════════════════════════════════════════ */

const http = require('http');
const os = require('os');
const util = require('util');
const crypto = require('crypto');
const {
  Client,
  GatewayIntentBits,
  Events,
  Options,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  AttachmentBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActivityType,
  ChannelType,
  PermissionFlagsBits,
  MessageFlags,
  InteractionContextType,
  version: DJS_VERSION,
} = require('discord.js');
const { joinVoiceChannel, entersState, VoiceConnectionStatus } = require('@discordjs/voice');

/* ═════════════════════════ CẤU HÌNH ═════════════════════════ */
const VERSION = '8.2.0';
const PORT = Number(process.env.PORT) || 10000;
const SELF_URL = (process.env.RENDER_EXTERNAL_URL || process.env.SELF_URL || '').replace(/\/+$/, '');
const DASH_KEY = (process.env.DASHBOARD_KEY || '').trim();
const DATA_CHANNEL_ID = (process.env.DATA_CHANNEL_ID || '').trim();
const PERSIST = Boolean(DATA_CHANNEL_ID);
const ENABLE_MEMBERS = /^(1|true|yes|on)$/i.test(process.env.ENABLE_MEMBERS || '');

const WATCHDOG_MS = 10_000; // canh gác các phòng mỗi 10 giây
const GRACE_MS = 20_000; // rớt quá 20 giây mới ép vào lại
const JOIN_TIMEOUT_MS = 30_000; // chờ tối đa 30 giây để vào phòng
const RESTORE_DELAY_MS = 8_000; // chờ bản cũ tắt hẳn (redeploy) rồi mới khôi phục
const SAVE_DEBOUNCE_MS = 3_000;
const BOOT_TIME = Date.now();

/* ═════════════════════════ TIỆN ÍCH ═════════════════════════ */
function splitList(s) {
  return String(s || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
}
const AUTO_JOIN_IDS = splitList(process.env.AUTO_JOIN);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randomOf = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clip = (s, n = 3800) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const mb = (b) => Math.round(b / 1048576);
const bar = (pct, len = 12) => {
  const f = Math.max(0, Math.min(len, Math.round((pct / 100) * len)));
  return '▰'.repeat(f) + '▱'.repeat(len - f);
};
const esc = (s) => String(s).replace(/([\\*_`~|>])/g, '\\$1'); // chữ thường (markdown)
const code = (s, n = 60) => String(s).replace(/`/g, "'").slice(0, n); // trong `code`
const ts = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

function fmtDur(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [d && `${d}d`, (d || h) && `${h}h`, `${m}m`, `${s % 60}s`].filter(Boolean).join(' ');
}
function memLimit() {
  const lim = process.constrainedMemory?.();
  return lim && lim < os.totalmem() ? lim : os.totalmem();
}

/* ═════════════════════ TOKEN + NHẬT KÝ (che token) ═════════════════════ */
function collectTokens() {
  const raw = [process.env.TOKEN_1 || process.env.Token1 || process.env.TOKEN || process.env.DISCORD_TOKEN];
  for (let n = 2; n <= 25; n++) raw.push(process.env[`TOKEN_${n}`] || process.env[`Token${n}`]);
  const clean = raw.filter(Boolean).map((t) => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  return [...new Set(clean)];
}
const TOKENS = collectTokens();

const LOG_MAX = 200;
const logBuf = [];
const TOKEN_RE = /[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}/g;
function redact(s) {
  let out = String(s).replace(TOKEN_RE, '[TOKEN]');
  for (const t of TOKENS) if (t.length > 20) out = out.split(t).join('[TOKEN]');
  return out;
}
const stamp = () => new Date().toLocaleTimeString('vi-VN', { hour12: false, timeZone: 'Asia/Ho_Chi_Minh' });
function writeLog(level, args) {
  const text = args
    .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.stack || a.message : util.inspect(a, { depth: 2 })))
    .join(' ');
  const line = `${stamp()} ${level} ${redact(text)}`;
  logBuf.push(line);
  if (logBuf.length > LOG_MAX) logBuf.shift();
  (level === 'ERR' ? console.error : level === 'WRN' ? console.warn : console.log)(line);
}
const log = {
  info: (...a) => writeLog('INF', a),
  warn: (...a) => writeLog('WRN', a),
  error: (...a) => writeLog('ERR', a),
};

/* ═════════════════════ DANH SÁCH BOT (TOKEN_1, TOKEN_2…) ═════════════════════ */
function makeClient() {
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates];
  if (ENABLE_MEMBERS) intents.push(GatewayIntentBits.GuildMembers); // đặc quyền: phải bật trong Developer Portal
  return new Client({
    intents,
    // Chỉ giữ cache cần thiết (bot không cần tin nhắn, thread, emoji…)
    makeCache: Options.cacheWithLimits({
      MessageManager: 0,
      GuildMessageManager: 0,
      ReactionManager: 0,
      ReactionUserManager: 0,
      PresenceManager: 0,
      ThreadManager: 0,
      ThreadMemberManager: 0,
      GuildForumThreadManager: 0,
      GuildTextThreadManager: 0,
      StageInstanceManager: 0,
      GuildScheduledEventManager: 0,
      GuildStickerManager: 0,
      GuildEmojiManager: 0,
      GuildInviteManager: 0,
      GuildBanManager: 0,
      AutoModerationRuleManager: 0,
      GuildMemberManager: { maxSize: 30, keepOverLimit: (m) => m.id === m.client.user?.id },
      UserManager: { maxSize: 30, keepOverLimit: (u) => u.id === u.client.user?.id },
    }),
    allowedMentions: { parse: [] },
  });
}

const workers = TOKENS.map((token, index) => ({
  index,
  id: `bot${index + 1}`, // cũng là "group" của @discordjs/voice — BẮT BUỘC khác nhau giữa các bot
  token,
  ready: false,
  tag: `Bot ${index + 1}`,
  client: makeClient(),
}));
const main = workers[0];
const isBotId = (id) => workers.some((w) => w.client.user?.id === id);

/* ═════════════════════ PHÂN QUYỀN + CHỬI ═════════════════════ */
const ownerIds = new Set(splitList(process.env.OWNER_IDS)); // + chủ app tự lấy lúc khởi động
const isOwner = (id) => ownerIds.has(id);
// "Server nhà": ở các server này CHỈ Chủ bot (+ HOME_ALLOW_IDS) dùng được, Admin của server đó cũng bị chặn
const HOME_GUILD_IDS = new Set(splitList(process.env.HOME_GUILD_IDS));
const HOME_ALLOW_IDS = new Set(splitList(process.env.HOME_ALLOW_IDS));
const HOME_ENV = (process.env.HOME_GUILD_ID || '').trim();
/** "Server chủ" của bạn: ở đó chỉ Chủ bot + role/người được cho phép mới dùng được bot (Admin thường bị chặn) */
const isHome = (guildId) => Boolean(guildId) && (guildId === HOME_ENV || guildId === db.home);
function memberRoleIds(i) {
  const r = i.member?.roles;
  if (Array.isArray(r)) return r;
  return r?.cache ? [...r.cache.keys()] : [];
}
function isWhitelisted(i) {
  const c = db.cfg[i.guildId];
  if (!c) return false;
  if (c.allowUsers?.includes(i.user.id)) return true;
  const mine = memberRoleIds(i);
  return Boolean(c.allowRoles?.some((id) => mine.includes(id)));
}
const isServerAdmin = (i) =>
  i.guild?.ownerId === i.user.id || Boolean(i.memberPermissions?.has(PermissionFlagsBits.Administrator));

const ROASTS = [
  '🤡 {u} Mày là cái thá gì mà dám đụng vào lệnh của tao? Không phải **Admin**, cũng chẳng phải **Chủ server** — cút!',
  '😤 {u} Quyền đâu mà bấm? Về mà xin cái role **Admin** rồi quay lại nói chuyện với tao!',
  '🗑️ {u} Lệnh này chỉ dành cho **Admin / Chủ server**. Còn mày thì ngồi im đó mà nhìn thôi con.',
  '🙄 {u} Tưởng bấm nhiều là tao nghe à? Không có quyền thì ngậm miệng lại, biến!',
  '💢 {u} Ngứa tay thì đi gãi, đừng có gõ lệnh của tao. Không phải Admin thì đứng sang một bên!',
  '🐔 {u} Gà vừa thôi! Role thì thấp tè mà đòi điều khiển bot, nhìn lại bản thân đi!',
  '🧠 {u} Óc chó à? Chỉ **Admin / Chủ server** mới được dùng, mày đọc không hiểu hả?',
  '🚫 {u} Tao chỉ nghe lời Admin với Chủ server. Mày là ai? Một con số không tròn trĩnh. Biến!',
  '😡 {u} Lần cuối tao nói: KHÔNG CÓ QUYỀN thì đừng đụng vào bot. Bấm nữa là tao ghi sổ đấy!',
  '🐸 {u} Ếch ngồi đáy giếng! Không phải Admin mà đòi ra lệnh cho tao à? Mơ đi cưng!',
  '📉 {u} Với cái quyền hạn của mày thì chỉ đủ để đứng nhìn thôi. Cút ra chỗ khác chơi!',
  '🤣 {u} Haha, tự tin dữ ha? Không có role Admin mà dám bấm lệnh. Xấu hổ chưa?',
  '🥱 {u} Lại là mày à? Không có quyền thì đừng làm phiền tao, đi chỗ khác chơi!',
  '🪦 {u} Cố bấm lệnh Admin khi không có quyền — nhìn thảm thật sự. Về đi!',
  '📢 {u} Mọi người làm chứng nhé: đứa này không phải Admin mà đòi sai bot kìa!',
];
const HOME_ROASTS = [
  '🏠 {u} Đây là nhà của Chủ bot! Có role Admin ở đây cũng vô dụng — tao chỉ nghe lời một mình ông chủ. Cút!',
  '🔒 {u} Server này khoá riêng cho Chủ bot. Admin hay không cũng đừng hòng sai được tao!',
  '😏 {u} Admin à? Ở đây thì chỉ là con số không thôi. Chỉ **Chủ bot** mới có quyền, lùi lại!',
  '🚷 {u} Nhà người ta, khách đừng có sai bảo chủ nhà. Biến!',
];
const OWNER_ROASTS = [
  '😒 {u} Làm Admin server thì giỏi lắm à? Lệnh này chỉ **Chủ bot** mới được đụng vào. Lùi lại!',
  '🛑 {u} Có chút quyền trong server mà tưởng mình là ông chủ của tao hả? Lệnh này không phải của mày!',
  '🤏 {u} Admin cỡ mày xài /treo, /thoat là đủ rồi. Lệnh này dành cho **Chủ bot**, đừng có vượt mặt!',
  '😏 {u} Ồ, Admin cơ đấy... nhưng lệnh này chỉ **Chủ bot** mới có quyền. Xuống!',
];

const HOME_ADMIN_ROASTS = [
  '😏 {u} Admin cỡ mày mà dám đụng vào bot của tao à? Ở server này tao chỉ nghe **Chủ bot** với người được cho phép thôi!',
  '🙄 {u} Có cái role Admin rồi tưởng mình ghê gớm lắm hả? Ở đây Admin cũng chỉ là người ngoài thôi, cút!',
  '🤡 {u} Admin à? Ở server này role đó vô giá trị với tao. Xin phép **Chủ bot** rồi hãy quay lại!',
  '🪪 {u} Mày là Admin thì sao? Server này không có tên mày trong danh sách. Biến!',
  '😤 {u} Lệnh của tao không phải thứ Admin muốn xài là xài. Muốn dùng thì xin **Chủ bot** cấp quyền!',
  '🧂 {u} Admin cái gì, ở đây không ai thèm quan tâm cái role đó. Đứng sang một bên!',
];

/** Cổng kiểm quyền dùng chung cho lệnh + nút + menu. Trả true nếu được phép. */
async function gate(i, { ownerOnly = false, permCmd = false } = {}) {
  const owner = isOwner(i.user.id);
  const home = isHome(i.guildId);
  const admin = isServerAdmin(i);
  const listed = isWhitelisted(i);
  let ok;
  if (ownerOnly) ok = owner; // lệnh toàn cục → chỉ Chủ bot
  else if (permCmd) ok = owner || (!home && admin); // /quyen: ở server chủ chỉ Chủ bot; server khác → Admin / Chủ server
  else ok = owner || (home ? listed : admin || listed); // server chủ: chỉ whitelist · server khác: Admin/Chủ server + whitelist
  if (ok) return true;
  log.info(`🚫 ${i.user.tag} (${i.user.id}) bị từ chối ${i.commandName ? `/${i.commandName}` : `nút ${i.customId}`} ở "${i.guild?.name}"${home ? ' [server chủ]' : ''}`);
  const pool = ownerOnly || permCmd ? (admin || listed ? OWNER_ROASTS : ROASTS) : home && admin ? HOME_ADMIN_ROASTS : ROASTS;
  const line = randomOf(pool).replaceAll('{u}', `<@${i.user.id}>`);
  await i.reply({ content: line, allowedMentions: { users: [i.user.id] } }).catch(() => {});
  return false;
}

/* ═════════════════════ TRẠNG THÁI TOÀN CỤC ═════════════════════ */
let stopping = false;
const rooms = new Map(); // khóa `${workerIndex}:${guildId}` → phòng (1 bot / 1 server = 1 phòng)

/* ═════════════ DỮ LIỆU BỀN VỮNG (ghi vào 1 kênh Discord riêng tư) ═════════════
 * Render free xóa file mỗi lần restart → lưu thẳng thành file JSON đính kèm
 * trong DATA_CHANNEL_ID. Mỗi lần lưu: gửi tin mới rồi xoá tin cũ (luôn còn 1 bản). */
const STORE_MARK = '🗄️ DỮ LIỆU HỆ THỐNG';
const db = { warns: {}, cfg: {}, home: null }; // warns[guildId][userId] = [{id,by,reason,at}] · cfg[guildId] = {...}
let storeMsg = null;
let persistOk = false; // đã đọc được kênh dữ liệu (lỗi → TẮT ghi để không đè dữ liệu cũ)
let stateReady = false; // khôi phục xong rồi mới được ghi
let saveTimer = null;
let saving = false;
let dirty = false;
const cfgOf = (guildId) => (db.cfg[guildId] ??= {});
/** Đang khởi động mà có bật lưu trữ → chưa cho sửa dữ liệu (tránh bị ghi đè khi nạp) */
const dbBusy = () => PERSIST && !stateReady;

async function dbLoad() {
  if (!PERSIST) return [];
  try {
    const ch = await main.client.channels.fetch(DATA_CHANNEL_ID);
    if (!ch || !ch.isTextBased()) throw new Error('DATA_CHANNEL_ID không phải kênh chữ');
    const msgs = await ch.messages.fetch({ limit: 50 });
    const mine = [...msgs.values()]
      .filter((m) => m.author?.id === main.client.user.id && m.content?.startsWith(STORE_MARK))
      .sort((a, b) => b.createdTimestamp - a.createdTimestamp);
    storeMsg = mine[0] || null;
    for (const old of mine.slice(1)) old.delete().catch(() => {}); // dọn bản trùng
    let saved = [];
    const att = storeMsg?.attachments?.first();
    if (att) {
      const res = await fetch(att.url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`tải dữ liệu lỗi HTTP ${res.status}`);
      const data = JSON.parse(await res.text());
      if (data.warns && typeof data.warns === 'object') db.warns = data.warns;
      if (data.cfg && typeof data.cfg === 'object') db.cfg = data.cfg;
      if (typeof data.home === 'string') db.home = data.home;
      if (Array.isArray(data.rooms)) saved = data.rooms;
    }
    persistOk = true;
    return saved;
  } catch (e) {
    persistOk = false;
    log.warn(`⚠️ Không đọc được kênh dữ liệu (${e.message}) → TẮT lưu trữ lần chạy này để không ghi đè dữ liệu cũ.`);
    return [];
  }
}

function scheduleSave() {
  if (!PERSIST || !persistOk || !stateReady || stopping) return;
  dirty = true;
  if (!saveTimer) saveTimer = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
}

async function flushSave() {
  saveTimer = null;
  if (stopping || !dirty) return;
  if (saving) return scheduleSave();
  saving = true;
  dirty = false;
  try {
    const payload = {
      v: 2,
      rooms: [...rooms.values()].map((r) => ({ g: r.guildId, c: r.channelId, b: workers[r.workerIndex].client.user?.id ?? null })),
      warns: db.warns,
      cfg: db.cfg,
      home: db.home,
    };
    const file = new AttachmentBuilder(Buffer.from(JSON.stringify(payload)), { name: 'treo-data.json' });
    const ch = await main.client.channels.fetch(DATA_CHANNEL_ID);
    const sent = await ch.send({ content: `${STORE_MARK} — đừng xoá tin nhắn này (${new Date().toISOString()})`, files: [file] });
    const old = storeMsg;
    storeMsg = sent;
    if (old) old.delete().catch(() => {});
  } catch (e) {
    dirty = true;
    log.warn(`⚠️ Lưu dữ liệu thất bại: ${e.message}`);
  } finally {
    saving = false;
    if (dirty && !stopping && !saveTimer) saveTimer = setTimeout(flushSave, 15_000);
  }
}

/** Gửi embed vào kênh nhật ký (log) của server nếu đã cài /setup logs */
async function guildLog(guildOrId, e) {
  const guild = typeof guildOrId === 'string' ? main?.client.guilds.cache.get(guildOrId) : guildOrId;
  const id = guild && db.cfg[guild.id]?.log;
  if (!id) return;
  try {
    const ch = await guild.channels.fetch(id);
    if (ch?.isTextBased()) await ch.send({ embeds: [e] });
  } catch { /* bỏ qua */ }
}

/* ═════════════════════ ĐỘNG CƠ TREO PHÒNG ═════════════════════ */
const keyOf = (w, guildId) => `${w.index}:${guildId}`;
const roomsIn = (guildId) => [...rooms.values()].filter((r) => r.guildId === guildId);
const roomAt = (channelId) => [...rooms.values()].find((r) => r.channelId === channelId);
const tagOf = (r) => `${workers[r.workerIndex].id} · ${r.guildName} › ${r.channelName}`;
const isLive = (r) => r.connection?.state?.status === VoiceConnectionStatus.Ready;
const stateIcon = (r) => (isLive(r) ? '🟢' : '🟠');
const fatal = (msg) => Object.assign(new Error(msg), { fatal: true });
const freeWorker = (guildId) =>
  workers.find((w) => w.ready && w.client.guilds.cache.has(guildId) && !rooms.has(keyOf(w, guildId)));

async function findChannel(id) {
  if (!/^\d{15,25}$/.test(String(id || ''))) return null;
  for (const w of workers) {
    if (!w.ready) continue;
    const ch = await w.client.channels.fetch(id).catch(() => null);
    if (ch) return ch;
  }
  return null;
}

function dropConnection(room) {
  const c = room.connection;
  room.connection = null;
  if (c && c.state.status !== VoiceConnectionStatus.Destroyed) {
    try { c.destroy(); } catch { /* đã hủy rồi */ }
  }
}

async function connectRoom(room) {
  const w = workers[room.workerIndex];
  const guild = w.client.guilds.cache.get(room.guildId);
  if (!guild) throw fatal('Bot này không còn ở trong server đó.');
  if (!guild.members.me) {
    try { await guild.members.fetchMe(); } catch { /* bỏ qua */ }
  }

  let channel;
  try {
    channel = await guild.channels.fetch(room.channelId);
  } catch (e) {
    if (e?.code === 10003) throw fatal('Phòng voice đã bị xoá.');
    if (e?.code === 50001) throw new Error('Bot không thấy phòng này — thiếu quyền **View Channel**.');
    throw e;
  }
  if (!channel || !channel.isVoiceBased()) throw fatal('Đây không phải phòng voice.');
  if (!channel.joinable) throw new Error('Bot thiếu quyền **View Channel / Connect** ở phòng này (hoặc phòng đã đầy).');

  room.guildName = guild.name;
  room.channelName = channel.name;

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    group: w.id, // mỗi bot 1 group riêng → nhiều bot chạy chung 1 process không đè nhau
    selfDeaf: true,
    selfMute: true,
  });
  connection.on('error', (e) => log.error(`⚠️ [${tagOf(room)}] lỗi voice: ${e.message}`));
  // Đường nhanh: mất kết nối thật (không tự nối lại trong 5s) → vào lại ngay, không chờ watchdog
  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    if (room.stopped || room.connection !== connection) return;
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      if (room.stopped || room.busy || room.connection !== connection) return;
      log.warn(`📴 [${tagOf(room)}] mất kết nối → vào lại ngay...`);
      reviveRoom(room);
    }
  });
  room.connection = connection;

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, JOIN_TIMEOUT_MS);
  } catch {
    dropConnection(room);
    throw new Error('Chờ 30 giây vẫn chưa vào được phòng (Discord chậm hoặc thiếu quyền).');
  }
  if (room.stopped) {
    dropConnection(room);
    throw new Error('Đã huỷ treo phòng này.');
  }
}

async function addRoom(w, channel, { keepOnFail = false } = {}) {
  const room = {
    key: keyOf(w, channel.guildId),
    workerIndex: w.index,
    guildId: channel.guildId,
    guildName: channel.guild?.name ?? '?',
    channelId: channel.id,
    channelName: channel.name,
    since: Date.now(),
    connection: null,
    busy: true,
    stopped: false,
    failures: 0,
    nextTry: 0,
    downSince: null,
  };
  rooms.set(room.key, room);
  try {
    await connectRoom(room);
  } catch (e) {
    if (!keepOnFail || e.fatal) {
      room.stopped = true;
      rooms.delete(room.key);
      dropConnection(room);
      throw e;
    }
    room.failures = 1;
    room.downSince = Date.now();
    room.nextTry = Date.now() + 15_000;
    log.warn(`⚠️ [${tagOf(room)}] chưa vào được, sẽ tự thử lại: ${e.message}`);
  } finally {
    room.busy = false;
  }
  scheduleSave();
  return room;
}

function stopRoom(room) {
  room.stopped = true;
  rooms.delete(room.key);
  dropConnection(room);
  scheduleSave();
}

async function reviveRoom(room) {
  if (room.stopped) return;
  room.busy = true;
  try {
    dropConnection(room);
    await connectRoom(room);
    room.downSince = null;
    room.failures = 0;
    log.info(`🔁 [${tagOf(room)}] đã vào lại phòng.`);
  } catch (e) {
    room.failures += 1;
    room.nextTry = Date.now() + Math.min(300_000, 10_000 * 2 ** Math.min(room.failures, 5));
    log.error(`⚠️ [${tagOf(room)}] vào lại thất bại (lần ${room.failures}): ${e.message}`);
    if (e.fatal) {
      room.stopped = true;
      rooms.delete(room.key);
      scheduleSave();
      log.error(`🗑️ [${tagOf(room)}] bỏ treo phòng này (${e.message})`);
      guildLog(room.guildId, embed(COLORS.err, '🗑️ BỎ TREO PHÒNG', `Phòng **${esc(room.channelName)}** không còn dùng được: ${e.message}`));
    }
  } finally {
    room.busy = false;
  }
}

/** Canh gác: phòng nào không còn "Ready" quá GRACE_MS thì vào lại (backoff tối đa 5 phút). */
function watchdog() {
  for (const room of [...rooms.values()]) {
    if (room.busy || room.stopped) continue;
    const conn = room.connection;

    const movedTo = conn?.joinConfig?.channelId; // admin kéo bot sang phòng khác → đi theo
    if (movedTo && movedTo !== room.channelId) {
      const g = workers[room.workerIndex].client.guilds.cache.get(room.guildId);
      room.channelId = movedTo;
      room.channelName = g?.channels.cache.get(movedTo)?.name || room.channelName;
      log.info(`↪️ [${tagOf(room)}] bot bị kéo sang phòng khác.`);
      scheduleSave();
    }

    if (conn?.state?.status === VoiceConnectionStatus.Ready) {
      room.downSince = null;
      room.failures = 0;
      continue;
    }
    room.downSince ??= Date.now();
    if (Date.now() - room.downSince < GRACE_MS || Date.now() < room.nextTry) continue;
    reviveRoom(room); // không await: chạy song song, tự bắt lỗi bên trong
  }
  updatePresence();
}

const presenceSig = new Map();
function updatePresence(force = false) {
  for (const w of workers) {
    if (!w.ready) continue;
    const mine = [...rooms.values()].filter((r) => r.workerIndex === w.index);
    const name =
      w.index === 0
        ? `🎧 Treo ${rooms.size} phòng • /menu`
        : mine.length
          ? `🎧 Đang treo: ${mine[0].channelName}`.slice(0, 100)
          : '😴 Đang rảnh • chờ lệnh';
    const prev = presenceSig.get(w.index);
    if (!force && prev && prev.name === name && Date.now() - prev.at < 600_000) continue;
    presenceSig.set(w.index, { name, at: Date.now() });
    try {
      w.client.user.setPresence({
        status: 'online',
        activities: [{ name, type: ActivityType.Streaming, url: 'https://twitch.tv/discord' }],
      });
    } catch { /* gateway chưa sẵn sàng */ }
  }
}

/** Dùng chung cho /treo và nút "Treo phòng". Trả { room, worker } hoặc { error: [tiêu đề, mô tả] } */
async function treoChannel(channel, { owner = false, guildId, botNo = null } = {}) {
  if (!channel || !channel.isVoiceBased?.() || (!owner && channel.guildId !== guildId)) {
    return { error: ['KHÔNG TÌM THẤY PHÒNG VOICE', 'ID sai, không phải phòng voice của server này, hoặc bot chưa có quyền **View Channel**.'] };
  }
  const dup = roomAt(channel.id);
  if (dup) return { error: ['PHÒNG NÀY ĐÃ CÓ BOT TREO', `**${esc(workers[dup.workerIndex].tag)}** đang treo ở đây rồi.`] };

  let w;
  if (botNo) {
    w = workers[botNo - 1];
    if (!w || !w.ready) return { error: ['BOT KHÔNG KHẢ DỤNG', `Không có bot số ${botNo} (hoặc bot đó đang offline).`] };
    if (!w.client.guilds.cache.has(channel.guildId)) return { error: ['BOT CHƯA Ở TRONG SERVER', `**${esc(w.tag)}** chưa được mời vào server này. Dùng \`/invite\` để lấy link.`] };
    if (rooms.has(keyOf(w, channel.guildId))) return { error: ['BOT ĐANG BẬN', `**${esc(w.tag)}** đang treo ở một phòng khác trong server này.`] };
  } else {
    w = freeWorker(channel.guildId);
    if (!w) {
      const busy = roomsIn(channel.guildId).map((r) => `• ${esc(workers[r.workerIndex].tag)} → **${esc(r.channelName)}**`).join('\n') || '• (chưa có bot nào ở server này)';
      return {
        error: ['HẾT BOT RẢNH',
          `Mỗi bot chỉ treo được 1 phòng / server.\n${busy}\n\nTreo thêm: thêm \`TOKEN_2\`, \`TOKEN_3\`… trên Render rồi \`/invite\` bot đó vào server. Hoặc \`/thoat\` để nhả 1 phòng.`],
      };
    }
  }
  try {
    return { room: await addRoom(w, channel), worker: w };
  } catch (e) {
    return { error: ['KHÔNG VÀO ĐƯỢC PHÒNG', e.message] };
  }
}

/* ═════════════════════ GIAO DIỆN (EMBED + MENU) ═════════════════════ */
const COLORS = { ok: '#00E676', err: '#FF3B30', warn: '#FFB300', info: '#5865F2', vip: '#E91E63', sys: '#9C27B0' };
const embed = (color, title, desc) => {
  const e = new EmbedBuilder().setColor(color).setTimestamp();
  if (title) e.setTitle(title);
  if (desc) e.setDescription(clip(desc, 4000));
  return e;
};
const fail = (title, desc) => embed(COLORS.err, `❌ ${title}`, desc);

function brand(e, footer) {
  const av = main?.ready ? main.client.user.displayAvatarURL({ size: 128 }) : null;
  const name = `Treo Voice 24/7 • v${VERSION}`;
  e.setAuthor(av ? { name, iconURL: av } : { name });
  if (av) e.setThumbnail(av);
  e.setFooter({ text: footer || 'Chỉ Admin / Chủ server • bấm 🔄 để làm mới' });
  return e;
}

const HEALTH = {
  ok: { color: COLORS.ok, icon: '🟢', text: 'Mọi thứ đang chạy ổn định' },
  warn: { color: COLORS.warn, icon: '🟠', text: 'Một số phòng đang nối lại' },
  down: { color: COLORS.err, icon: '🔴', text: 'Bot chính đang offline' },
};
function health() {
  const all = [...rooms.values()];
  const live = all.filter(isLive).length;
  const level = !main?.ready ? 'down' : live < all.length ? 'warn' : 'ok';
  return { level, live, total: all.length, botsUp: workers.filter((w) => w.ready).length, botsTotal: workers.length };
}

const roomLine = (r) => `${stateIcon(r)} **${esc(r.channelName)}** · \`${workers[r.workerIndex].id}\` · ⏱ ${fmtDur(Date.now() - r.since)}`;
const persistLabel = () => (PERSIST ? (persistOk ? '✅ Tự lưu' : '⚠️ Lỗi kênh dữ liệu') : AUTO_JOIN_IDS.length ? '📌 AUTO_JOIN' : '❌ Chưa bật');
const persistLine = (room) => {
  if (PERSIST && persistOk) return '✅ Đã lưu — bot tự vào lại sau khi restart.';
  if (AUTO_JOIN_IDS.includes(room.channelId)) return '📌 Có trong `AUTO_JOIN` — luôn tự vào lại.';
  if (PERSIST) return '⚠️ Kênh dữ liệu đang lỗi — kiểm tra quyền của bot ở kênh đó.';
  return `⚠️ Chưa bật lưu trữ. Đặt \`DATA_CHANNEL_ID\` (khuyên dùng) hoặc thêm \`${room.channelId}\` vào \`AUTO_JOIN\`.`;
};
const noStoreNote = () => (PERSIST && persistOk ? '' : '\n\n⚠️ _Chưa bật lưu trữ (`DATA_CHANNEL_ID`) nên dữ liệu này sẽ mất khi bot restart._');

const P = PermissionFlagsBits;
const VOICE_PERM = P.ViewChannel | P.Connect;
const MAIN_PERM = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.Connect, P.KickMembers, P.BanMembers,
  P.ModerateMembers, P.ManageMessages, P.ManageChannels, P.ManageRoles, P.ManageNicknames, P.ManageGuild, P.MentionEveryone]
  .reduce((a, b) => a | b, 0n);
function inviteUrl(w) {
  const isMain = w.index === 0;
  const scope = isMain ? 'bot%20applications.commands' : 'bot';
  return `https://discord.com/oauth2/authorize?client_id=${w.client.user.id}&scope=${scope}&permissions=${isMain ? MAIN_PERM : VOICE_PERM}`;
}

function successEmbed(room, w) {
  return embed(COLORS.ok, '🚀 TREO VOICE THÀNH CÔNG', '> Bot đã vào phòng và sẽ **tự vào lại** nếu bị văng. ⚡').addFields(
    { name: '🔊 Phòng', value: `\`${code(room.channelName)}\``, inline: true },
    { name: '🏠 Server', value: `\`${code(room.guildName)}\``, inline: true },
    { name: '🤖 Bot', value: `\`${code(w.tag)}\``, inline: true },
    { name: '💾 Lưu trữ', value: persistLine(room) },
  );
}

function logsEmbed(n = 12) {
  const body = clip(logBuf.slice(-n).map((l) => clip(l, 220)).join('\n') || '(trống)', 3600).replace(/```/g, "'''");
  return brand(embed(COLORS.sys, '📜 NHẬT KÝ GẦN NHẤT', `\`\`\`\n${body}\n\`\`\``), 'Token luôn được che thành [TOKEN]');
}

const chMention = (id) => (id ? `<#${id}>` : '`chưa đặt`');

const PAGES = {
  home(ctx) {
    const h = health();
    const st = HEALTH[h.level];
    const rss = process.memoryUsage().rss;
    const lim = memLimit();
    const stats = [
      `Phòng treo  ${h.live}/${h.total}`,
      `Bot online  ${h.botsUp}/${h.botsTotal}`,
      `Uptime      ${fmtDur(Date.now() - BOOT_TIME)}`,
      `Ping        ${main?.ready ? main.client.ws.ping : '—'} ms`,
      `RAM         ${bar(Math.round((rss / lim) * 100))} ${mb(rss)}/${mb(lim)}MB`,
    ].join('\n');
    const mine = roomsIn(ctx.guildId);
    const e = new EmbedBuilder()
      .setColor(st.color)
      .setTimestamp()
      .setTitle('🎧 TRUNG TÂM ĐIỀU KHIỂN')
      .setDescription(`${st.icon} **${st.text}**\n\`\`\`\n${stats}\n\`\`\``)
      .addFields(
        { name: `🏠 Server này (${mine.length})`, value: mine.length ? clip(mine.map(roomLine).join('\n'), 1000) : '_Chưa treo phòng nào — bấm ➕ **Treo phòng**_' },
        { name: '🧭 Bắt đầu nhanh', value: '➕ **Treo phòng** → chọn phòng voice\n🛑 **Rời phòng** → thu hồi bot\n🛡️ Mục **Quản trị** & ⚙️ **Cài đặt** trong menu bên trên' },
      );
    return brand(e);
  },

  rooms(ctx) {
    const list = roomsIn(ctx.guildId);
    const free = workers.filter((w) => w.ready && w.client.guilds.cache.has(ctx.guildId) && !rooms.has(keyOf(w, ctx.guildId))).length;
    const e = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTimestamp()
      .setTitle('🎧 PHÒNG ĐANG TREO Ở SERVER NÀY')
      .setDescription(list.length ? clip(list.map(roomLine).join('\n'), 3800) : '_Chưa treo phòng nào. Bấm ➕ **Treo phòng** hoặc dùng `/treo`._')
      .addFields(
        { name: '🎧 Đang treo', value: `\`${list.length}\``, inline: true },
        { name: '🤖 Bot còn rảnh', value: `\`${free}\``, inline: true },
        { name: '💾 Lưu phòng', value: persistLabel(), inline: true },
      );
    return brand(e);
  },

  bots() {
    const lines = workers.map((w) => {
      if (!w.ready) return `🔴 **${esc(w.tag)}** — offline`;
      const n = [...rooms.values()].filter((r) => r.workerIndex === w.index).length;
      return `🟢 **${esc(w.tag)}**${w.index === 0 ? ' _(chính)_' : ''}\n   📡 ${w.client.ws.ping}ms · 🏰 ${w.client.guilds.cache.size} server · 🎧 ${n} phòng\n   🔗 [Mời vào server](${inviteUrl(w)})`;
    });
    const e = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTimestamp()
      .setTitle('🤖 DÀN BOT')
      .setDescription(clip(`${lines.join('\n\n')}\n\n> Mỗi bot treo được **1 phòng / server**. Muốn treo thêm → thêm \`TOKEN_2\`, \`TOKEN_3\`… rồi mời bot đó vào server.`, 4000));
    return brand(e);
  },

  mod(ctx) {
    const warnTotal = Object.values(db.warns[ctx.guildId] || {}).reduce((n, a) => n + a.length, 0);
    const c = db.cfg[ctx.guildId] || {};
    const e = new EmbedBuilder()
      .setColor(COLORS.err)
      .setTimestamp()
      .setTitle('🛡️ QUẢN TRỊ SERVER')
      .setDescription('> Bot điều hành server như một chủ box thực thụ. Mọi lệnh đều kiểm tra role & quyền bot trước khi làm.')
      .addFields(
        { name: '🔨 Xử phạt', value: '`/kick` `/ban` `/unban`\n`/timeout` `/untimeout`\n`/warn` `/warnings` `/clearwarns`' },
        { name: '🧹 Dọn dẹp & kênh', value: '`/purge` `/lock` `/unlock` `/slowmode`' },
        { name: '🧰 Quản lý', value: '`/role` `/nick` `/say` `/announce`' },
        { name: '🤖 AutoMod', value: '`/automod spam | links | mentions | keywords | xem | tat`' },
        { name: '📊 Thống kê', value: `⚠️ Cảnh cáo đang lưu: \`${warnTotal}\`\n📜 Kênh log: ${chMention(c.log)}\n💾 Lưu trữ: ${persistLabel()}` },
      );
    return brand(e);
  },

  cfg(ctx) {
    const c = db.cfg[ctx.guildId] || {};
    const e = new EmbedBuilder()
      .setColor(COLORS.sys)
      .setTimestamp()
      .setTitle('⚙️ CÀI ĐẶT SERVER')
      .setDescription('Chọn kênh / role ở các menu bên dưới để cấu hình ngay. Muốn **tắt** một mục → dùng lệnh `/setup`.')
      .addFields(
        { name: '📜 Kênh nhật ký (log)', value: chMention(c.log), inline: true },
        { name: '👋 Kênh chào mừng', value: chMention(evGet(ctx.guildId, 'join').ch), inline: true },
        { name: '🎭 Role tự động', value: c.autorole ? `<@&${c.autorole}>` : '`chưa đặt`', inline: true },
        { name: '⚠️ Giới hạn cảnh cáo', value: c.warnLimit ? `\`${c.warnLimit} lần → timeout 1 giờ\`` : '`tắt`', inline: true },
        { name: '👥 Intent thành viên', value: ENABLE_MEMBERS ? '✅ Bật' : '❌ Tắt (cần cho chào mừng / auto-role)', inline: true },
        { name: '💾 Lưu trữ', value: persistLabel(), inline: true },
      );
    return brand(e, 'Chọn ở menu bên dưới để lưu ngay');
  },

  system(ctx) {
    const mem = process.memoryUsage();
    const lim = memLimit();
    const cpus = os.cpus();
    const stats = [
      `RAM    ${bar(Math.round((mem.rss / lim) * 100))} ${mb(mem.rss)}/${mb(lim)}MB`,
      `Heap   ${bar(Math.round((mem.heapUsed / mem.heapTotal) * 100))} ${mb(mem.heapUsed)}/${mb(mem.heapTotal)}MB`,
      `Uptime ${fmtDur(Date.now() - BOOT_TIME)}`,
      `Node   ${process.version}`,
      `d.js   ${DJS_VERSION}`,
    ].join('\n');
    const e = new EmbedBuilder()
      .setColor(COLORS.sys)
      .setTimestamp()
      .setTitle('💻 HỆ THỐNG')
      .setDescription(`\`\`\`\n${stats}\n\`\`\``)
      .addFields(
        { name: '⚙️ CPU', value: `\`${code(cpus[0]?.model || 'Unknown', 80)} × ${cpus.length}\`` },
        { name: '💾 Lưu trữ', value: persistLabel(), inline: true },
        { name: '☁️ Nền tảng', value: process.env.RENDER ? '`Render`' : `\`${os.platform()}\``, inline: true },
        { name: '🌐 Dashboard', value: ctx.owner ? SELF_URL || '`chưa có URL`' : '`chỉ Chủ bot thấy`', inline: true },
      );
    return brand(e);
  },

  help() {
    const e = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTimestamp()
      .setTitle('📖 HƯỚNG DẪN & LỆNH')
      .setDescription('> 🔒 **Admin / Chủ server** (hoặc role được cho phép bằng `/quyen`) dùng được. Ai khác bấm → bot chửi thẳng mặt. 😈')
      .addFields(
        { name: '🎧 Voice', value: '`/menu` bảng điều khiển · `/treo` · `/thoat`\n`/status` · `/invite`' },
        { name: '🔨 Xử phạt', value: '`/kick` `/ban` `/unban` `/timeout` `/untimeout`\n`/warn` `/warnings` `/clearwarns`' },
        { name: '🧹 Quản lý', value: '`/purge` `/lock` `/unlock` `/slowmode`\n`/role` `/nick` `/say` `/announce`' },
        { name: '⚙️ Cấu hình', value: '`/setup` log · chào mừng · auto-role · giới hạn cảnh cáo\n`/automod` spam · link mời · mention · từ khoá\n`/quyen` cho role / người được dùng bot\n`/thongbao` tin chào / tạm biệt có GIF, ảnh, icon' },
        { name: 'ℹ️ Thông tin', value: '`/userinfo` `/serverinfo` `/avatar` `/system` `/ping`' },
        { name: '👑 Chỉ Chủ bot', value: '`/listtreo` `/servers` `/broadcast` `/log` `/restart`' },
        { name: '💡 Mẹo', value: '• Bot bị kick / rớt mạng sẽ **tự vào lại**\n• Muốn rời hẳn → `/thoat`\n• Treo 2+ phòng cùng server cần bot phụ (`TOKEN_2`…)' },
      );
    return brand(e);
  },

  perm(ctx) {
    const c = db.cfg[ctx.guildId] || {};
    const home = isHome(ctx.guildId);
    const roles = (c.allowRoles || []).map((id) => `<@&${id}>`);
    const users = (c.allowUsers || []).map((id) => `<@${id}>`);
    const e = new EmbedBuilder()
      .setColor(home ? COLORS.vip : COLORS.sys)
      .setTimestamp()
      .setTitle('🔐 PHÂN QUYỀN')
      .setDescription(home
        ? '🏠 **Đây là server chủ.** Chỉ **Chủ bot** và các role / người được cho phép mới dùng được bot. Admin thường bị chặn (và bị chửi).'
        : '🌍 **Admin và Chủ server** dùng bot bình thường. Có thể cho thêm role / người khác (không cần Admin) dùng bot.')
      .addFields(
        { name: `🎭 Role được phép (${roles.length})`, value: roles.length ? clip(roles.join(' '), 1000) : '`chưa có`' },
        { name: `👤 Người được phép (${users.length})`, value: users.length ? clip(users.join(' '), 1000) : '`chưa có`' },
        { name: '📌 Lưu ý', value: 'Role / người được phép dùng **mọi lệnh** (trừ lệnh Chủ bot và `/quyen`).\nChọn role ở menu bên dưới để thêm; chọn ở menu gỡ để xoá.' },
      );
    return brand(e, 'Chỉ Chủ bot (server chủ) / Admin (server khác) được đổi mục này');
  },

  logs() {
    return logsEmbed(12);
  },
};

const PAGE_META = [
  { id: 'home', label: '🏠 Tổng quan', desc: 'Tình trạng hệ thống & phòng của server' },
  { id: 'rooms', label: '🎧 Phòng đang treo', desc: 'Danh sách phòng treo ở server này' },
  { id: 'bots', label: '🤖 Dàn bot', desc: 'Trạng thái từng bot & link mời' },
  { id: 'mod', label: '🛡️ Quản trị', desc: 'Các lệnh xử phạt, dọn dẹp, AutoMod' },
  { id: 'perm', label: '🔐 Phân quyền', desc: 'Cho role / người được dùng bot' },
  { id: 'cfg', label: '⚙️ Cài đặt', desc: 'Kênh log, chào mừng, auto-role bằng menu' },
  { id: 'system', label: '💻 Hệ thống', desc: 'RAM, CPU, uptime, lưu trữ' },
  { id: 'help', label: '📖 Hướng dẫn', desc: 'Danh sách lệnh & phân quyền' },
  { id: 'logs', label: '📜 Nhật ký', desc: 'Log gần nhất (chỉ Chủ bot)', owner: true },
];

const ctxOf = (i) => ({ guildId: i.guildId, owner: isOwner(i.user.id) });
const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

const cfgRows = () => [
  new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder().setCustomId('sl').setPlaceholder('📜 Chọn kênh nhật ký (log)…').setChannelTypes(...textTypes).setMinValues(1).setMaxValues(1)),
  new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder().setCustomId('sw').setPlaceholder('👋 Chọn kênh chào mừng…').setChannelTypes(...textTypes).setMinValues(1).setMaxValues(1)),
  new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder().setCustomId('sr').setPlaceholder('🎭 Chọn role tự động cho thành viên mới…').setMinValues(1).setMaxValues(1)),
];

function permRows(ctx) {
  const c = db.cfg[ctx.guildId] || {};
  const rows = [new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder().setCustomId('pa').setPlaceholder('➕ Chọn role để CHO PHÉP dùng bot…').setMinValues(1).setMaxValues(1))];
  const opts = [
    ...(c.allowRoles || []).map((id) => new StringSelectMenuOptionBuilder().setLabel(`🎭 ${guildRoleName(ctx.guildId, id)}`.slice(0, 100)).setValue(`r:${id}`).setDescription('Gỡ quyền của role này')),
    ...(c.allowUsers || []).map((id) => new StringSelectMenuOptionBuilder().setLabel(`👤 ${id}`.slice(0, 100)).setValue(`u:${id}`).setDescription('Gỡ quyền của người này')),
  ].slice(0, 25);
  if (opts.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('pr').setPlaceholder('➖ Chọn để GỠ quyền…').addOptions(opts)));
  }
  return rows;
}
const guildRoleName = (guildId, id) => main?.client.guilds.cache.get(guildId)?.roles.cache.get(id)?.name || id;

function panelView(ctx, page = 'home') {
  const metas = PAGE_META.filter((m) => !m.owner || ctx.owner);
  const cur = metas.some((m) => m.id === page) ? page : 'home';
  const select = new StringSelectMenuBuilder()
    .setCustomId('pg')
    .setPlaceholder('📂 Chọn mục để xem…')
    .addOptions(
      metas.map((m) =>
        new StringSelectMenuOptionBuilder().setLabel(m.label).setValue(m.id).setDescription(m.desc).setDefault(m.id === cur)),
    );
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('jn').setLabel('Treo phòng').setEmoji('➕').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('lv').setLabel('Rời phòng').setEmoji('🛑').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`rf:${cur}`).setLabel('Làm mới').setEmoji('🔄').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('cl').setLabel('Đóng').setEmoji('✖️').setStyle(ButtonStyle.Secondary),
  );
  const rows = [new ActionRowBuilder().addComponents(select)];
  if (cur === 'cfg') rows.push(...cfgRows());
  if (cur === 'perm') rows.push(...permRows(ctx));
  if (cur === 'ev') rows.push(...evRows());
  rows.push(buttons);
  return { embeds: [PAGES[cur](ctx)], components: rows };
}

function openPanel(i, page) {
  const view = panelView(ctxOf(i), page);
  return i.reply(i.options.getBoolean('cong_khai') ? view : { ...view, flags: MessageFlags.Ephemeral });
}

/* ═════════════════════ NÚT + MENU CHỌN (bảng điều khiển) ═════════════════════ */
const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
const joinRows = () => [
  new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder().setCustomId('js').setPlaceholder('🔊 Chọn phòng voice…').setChannelTypes(...voiceTypes).setMinValues(1).setMaxValues(1),
  ),
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('jm').setLabel('Dùng phòng tôi đang ngồi').setEmoji('🎙️').setStyle(ButtonStyle.Secondary),
  ),
];

async function joinFromComponent(i, channelId) {
  if (!channelId) {
    return i.update({ content: '❌ Bạn chưa ngồi trong phòng voice nào. Hãy vào 1 phòng rồi bấm lại, hoặc chọn phòng ở menu.', components: joinRows() });
  }
  await i.update({ content: '⏳ **Đang vào phòng…** (tối đa 30 giây)', embeds: [], components: [] });
  const channel = await findChannel(channelId);
  const res = await treoChannel(channel, { owner: isOwner(i.user.id), guildId: i.guildId });
  if (res.room) guildLog(i.guild, embed(COLORS.ok, '🎧 TREO PHÒNG', `<@${i.user.id}> đã treo **${esc(res.room.channelName)}** bằng \`${res.worker.id}\`.`));
  return i.editReply({ content: '', embeds: [res.error ? fail(...res.error) : successEmbed(res.room, res.worker)], components: [] });
}

async function leavePrompt(i) {
  const list = roomsIn(i.guildId);
  if (!list.length) {
    return i.reply({ embeds: [fail('KHÔNG CÓ GÌ ĐỂ RỜI', 'Server này chưa treo phòng nào.')], flags: MessageFlags.Ephemeral });
  }
  const options = list.slice(0, 24).map((r) =>
    new StringSelectMenuOptionBuilder()
      .setLabel(`🔊 ${r.channelName}`.slice(0, 100))
      .setValue(r.key)
      .setDescription(`${workers[r.workerIndex].tag} • ${fmtDur(Date.now() - r.since)}`.slice(0, 100)),
  );
  if (list.length > 1) {
    options.push(new StringSelectMenuOptionBuilder().setLabel('🧹 Rời tất cả phòng').setValue('__all__').setDescription(`Thu hồi ${list.length} bot khỏi server này`));
  }
  const menu = new StringSelectMenuBuilder().setCustomId('ls').setPlaceholder('🛑 Chọn phòng cho bot rời…').addOptions(options);
  return i.reply({ content: '🛑 **Chọn phòng cho bot rời:**', components: [new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.Ephemeral });
}

async function leaveSelected(i) {
  const v = i.values?.[0];
  const list = roomsIn(i.guildId);
  const targets = v === '__all__' ? list : list.filter((r) => r.key === v);
  if (!targets.length) return i.update({ content: '⚠️ Phòng đó đã được rời từ trước rồi.', components: [] });
  const names = targets.map((r) => `**${esc(r.channelName)}**`).join(', ');
  targets.forEach((r) => stopRoom(r));
  guildLog(i.guild, embed(COLORS.warn, '🛑 RỜI PHÒNG', `<@${i.user.id}> đã thu hồi bot khỏi: ${names}`));
  return i.update({ content: '', embeds: [embed(COLORS.warn, '🛑 ĐÃ RỜI PHÒNG VOICE', `> Đã thu hồi bot khỏi: ${names}`)], components: [] });
}

async function permAdd(i) {
  if (dbBusy()) return i.reply({ content: '⏳ Bot đang khởi động, thử lại sau vài giây nhé.', flags: MessageFlags.Ephemeral });
  const id = i.values?.[0];
  const role = i.guild?.roles.cache.get(id);
  if (!role || role.id === i.guildId || role.managed) {
    return i.reply({ content: '❌ Role này không thêm được (@everyone / role của bot).', flags: MessageFlags.Ephemeral });
  }
  const c = cfgOf(i.guildId);
  c.allowRoles ??= [];
  if (!c.allowRoles.includes(id)) {
    if (c.allowRoles.length >= 20) return i.reply({ content: '❌ Tối đa 20 role được phép.', flags: MessageFlags.Ephemeral });
    c.allowRoles.push(id);
    scheduleSave();
  }
  return i.update(panelView(ctxOf(i), 'perm'));
}

async function permRemove(i) {
  if (dbBusy()) return i.reply({ content: '⏳ Bot đang khởi động, thử lại sau vài giây nhé.', flags: MessageFlags.Ephemeral });
  const v = String(i.values?.[0] || '');
  const id = v.slice(2);
  const c = cfgOf(i.guildId);
  if (v.startsWith('r:')) c.allowRoles = (c.allowRoles || []).filter((x) => x !== id);
  else if (v.startsWith('u:')) c.allowUsers = (c.allowUsers || []).filter((x) => x !== id);
  scheduleSave();
  return i.update(panelView(ctxOf(i), 'perm'));
}

/** Lưu 1 mục cài đặt từ menu chọn trong trang ⚙️ Cài đặt */
async function saveSetting(i, kind) {
  if (dbBusy()) return i.reply({ content: '⏳ Bot đang khởi động, thử lại sau vài giây nhé.', flags: MessageFlags.Ephemeral });
  const id = i.values?.[0];
  const c = cfgOf(i.guildId);
  if (kind === 'sr') {
    const role = i.guild?.roles.cache.get(id);
    if (!role || role.managed || role.id === i.guildId) {
      return i.reply({ content: '❌ Role này không dùng làm auto-role được (role của bot / @everyone).', flags: MessageFlags.Ephemeral });
    }
    c.autorole = id;
  } else if (kind === 'sl') {
    c.log = id;
  } else {
    evCfg(i.guildId, 'join').ch = id;
  }
  scheduleSave();
  return i.update(panelView(ctxOf(i), 'cfg'));
}

async function onComponent(i) {
  const [kind, arg] = i.customId.split(':');
  if (!['pg', 'rf', 'cl', 'jn', 'js', 'jm', 'lv', 'ls', 'sl', 'sw', 'sr', 'pa', 'pr', 'ej', 'el', 'em'].includes(kind)) return;
  if (!(await gate(i, { permCmd: kind === 'pa' || kind === 'pr' }))) return;
  const ctx = ctxOf(i);
  try {
    switch (kind) {
      case 'pg': return await i.update(panelView(ctx, i.values?.[0]));
      case 'rf': return await i.update(panelView(ctx, arg));
      case 'cl': return await i.update({ content: '✅ Đã đóng bảng điều khiển.', embeds: [], components: [] });
      case 'jn': return await i.reply({ content: '🎧 **Chọn phòng voice cần treo** (hoặc bấm nút nếu bạn đang ngồi trong phòng):', components: joinRows(), flags: MessageFlags.Ephemeral });
      case 'js': return await joinFromComponent(i, i.values?.[0]);
      case 'jm': return await joinFromComponent(i, i.member?.voice?.channelId);
      case 'lv': return await leavePrompt(i);
      case 'ls': return await leaveSelected(i);
      case 'sl': case 'sw': case 'sr': return await saveSetting(i, kind);
      case 'pa': return await permAdd(i);
      case 'pr': return await permRemove(i);
      case 'ej': return await evSetChannel(i, 'join');
      case 'el': return await evSetChannel(i, 'leave');
      case 'em': return await evMenu(i);
      default: return undefined;
    }
  } catch (err) {
    log.error(`💥 Lỗi thành phần "${i.customId}":`, err);
    const payload = { embeds: [fail('LỖI NỘI BỘ', 'Có lỗi xảy ra, thử lại sau nhé.')], components: [] };
    if (i.deferred || i.replied) await i.editReply(payload).catch(() => {});
    else await i.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {});
    return undefined;
  }
}

/* ═════════════ TIN CHÀO MỪNG / TẠM BIỆT (GIF, ảnh, icon — chỉnh được) ═════════════
 * Cần ENABLE_MEMBERS=1 + bật SERVER MEMBERS INTENT thì bot mới tự gửi khi có người vào / rời. */
const EVENT_DEFAULT = {
  join: {
    title: '🎉 THÀNH VIÊN MỚI',
    text: '👋 Chào mừng {user} đến với **{server}**!\nBạn là thành viên thứ **{count}** 🎊',
    color: COLORS.ok,
    footer: '{server} • {count} thành viên',
  },
  leave: {
    title: '👋 TẠM BIỆT',
    text: '😢 **{name}** đã rời khỏi **{server}**.\nĐã gắn bó từ {joined}. Còn lại **{count}** thành viên.',
    color: COLORS.warn,
    footer: '{server} • còn {count} thành viên',
  },
};
const EVENT_LABEL = { join: 'chào mừng (vào)', leave: 'tạm biệt (rời)' };

/** Đọc cấu hình (không tạo mới). Tự hiểu cả cấu hình cũ cfg.welcome / cfg.welcomeMsg. */
function evGet(guildId, kind) {
  const c = db.cfg[guildId] || {};
  const x = c[kind];
  if (kind === 'join' && !x?.ch && c.welcome) return { ...(x || {}), ch: c.welcome, text: x?.text ?? c.welcomeMsg };
  return x || {};
}
/** Lấy cấu hình để SỬA (tạo mới + chuyển dữ liệu cũ sang) */
function evCfg(guildId, kind) {
  const c = cfgOf(guildId);
  c[kind] ??= {};
  if (kind === 'join' && c.welcome && !c.join.ch) {
    c.join.ch = c.welcome;
    if (c.welcomeMsg && !c.join.text) c.join.text = c.welcomeMsg;
  }
  if (kind === 'join') { delete c.welcome; delete c.welcomeMsg; }
  return c[kind];
}
const parseHex = (s) => (/^#?[0-9a-f]{6}$/i.test(String(s || '').trim()) ? `#${String(s).trim().replace('#', '')}` : null);
const parseImages = (s) => [...new Set(String(s || '').split(/[\s,;]+/).filter((u) => /^https:\/\/\S+$/i.test(u)))].slice(0, 10);

/** Thay biến {user} {name} {tag} {id} {server} {count} {joined} {age} {date} */
function fill(tpl, m, guild) {
  const user = m.user ?? m;
  const map = {
    user: `<@${user.id}>`,
    name: m.displayName || user.globalName || user.username || 'Ai đó',
    tag: user.username || 'ai đó',
    id: user.id,
    server: guild.name,
    count: String(guild.memberCount),
    joined: m.joinedTimestamp ? ts(m.joinedTimestamp) : 'một thời gian',
    age: user.createdTimestamp ? ts(user.createdTimestamp) : '—',
    date: ts(Date.now(), 'F'),
  };
  return String(tpl).replace(/\{(user|name|tag|id|server|count|joined|age|date)\}/g, (_, k) => map[k]);
}

/** Dựng nội dung tin (embed / text / link) cho 1 người */
function eventPayload(kind, m, guild) {
  const c = evGet(guild.id, kind);
  const D = EVENT_DEFAULT[kind];
  const user = m.user ?? m;
  const text = clip(fill(c.text || D.text, m, guild), 3800);
  const imgs = (c.images || []).filter(Boolean);
  const img = imgs.length ? randomOf(imgs) : null; // nhiều GIF → chọn ngẫu nhiên mỗi lần
  const style = c.style || 'embed';
  if (style === 'text') return { content: clip(text, 1900) };
  if (style === 'link') return { content: clip(img ? `${text}\n${img}` : text, 1990) }; // Discord tự hiện GIF tenor/giphy
  const e = embed(c.color || D.color, clip(fill(c.title || D.title, m, guild), 250), text);
  if (c.avatar !== false) {
    const av = user.displayAvatarURL?.({ size: 256 });
    if (av) e.setThumbnail(av);
  }
  if (img) e.setImage(img);
  e.setFooter({ text: clip(fill(c.footer ?? D.footer, m, guild), 200) });
  return { embeds: [e] };
}

async function sendEvent(kind, m, guild) {
  const c = evGet(guild.id, kind);
  if (!c.ch) return null;
  const ch = await guild.channels.fetch(c.ch).catch(() => null);
  if (!ch?.isTextBased()) return null;
  const uid = (m.user ?? m).id;
  const sent = await ch.send({ ...eventPayload(kind, m, guild), allowedMentions: kind === 'join' ? { users: [uid] } : { parse: [] } });
  for (const emo of (c.react || []).slice(0, 3)) await sent.react(emo).catch(() => {}); // thả icon vào tin
  return sent;
}

const sampleOf = (i) => (i.member?.user ? i.member : { id: i.user.id, user: i.user, displayName: i.user.username, joinedTimestamp: Date.now() - 3 * 86400_000 });

PAGES.ev = (ctx) => {
  const line = (kind) => {
    const c = evGet(ctx.guildId, kind);
    return [
      `📍 Kênh: ${chMention(c.ch)}`,
      `🎨 Kiểu: \`${c.style || 'embed'}\` · 🖼️ Ảnh/GIF: \`${(c.images || []).length}\` · 🧑 Avatar: ${c.avatar === false ? '❌' : '✅'}`,
      `😀 Icon: ${(c.react || []).join(' ') || '—'}${kind === 'join' ? ` · ✉️ DM: ${c.dm ? '✅' : '❌'}` : ''}`,
    ].join('\n');
  };
  const e = new EmbedBuilder()
    .setColor(COLORS.ok)
    .setTimestamp()
    .setTitle('🎉 CHÀO MỪNG & TẠM BIỆT')
    .setDescription('Bot gửi tin cho **từng người** vào / rời server, có GIF, ảnh, icon. Chọn kênh hoặc sửa nội dung ở menu bên dưới.')
    .addFields(
      { name: '📥 Tin chào (người vào)', value: line('join') },
      { name: '📤 Tin tạm biệt (người rời)', value: line('leave') },
      { name: '👥 Intent thành viên', value: ENABLE_MEMBERS ? '✅ Đang bật' : '❌ Tắt — cần bật SERVER MEMBERS INTENT + biến `ENABLE_MEMBERS=1`' },
      { name: '🧩 Biến dùng được', value: '`{user}` `{name}` `{tag}` `{id}` `{server}` `{count}` `{joined}` `{age}` `{date}`' },
    );
  return brand(e, 'Lệnh chi tiết: /thongbao');
};
PAGE_META.splice(PAGE_META.findIndex((m) => m.id === 'cfg') + 1, 0,
  { id: 'ev', label: '🎉 Chào mừng & tạm biệt', desc: 'GIF, ảnh, icon, nội dung cho người vào / rời' });

function evRows() {
  const opt = (label, value, desc) => new StringSelectMenuOptionBuilder().setLabel(label).setValue(value).setDescription(desc);
  return [
    new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder().setCustomId('ej').setPlaceholder('📥 Chọn kênh CHÀO thành viên mới…').setChannelTypes(...textTypes).setMinValues(1).setMaxValues(1)),
    new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder().setCustomId('el').setPlaceholder('📤 Chọn kênh TẠM BIỆT thành viên rời…').setChannelTypes(...textTypes).setMinValues(1).setMaxValues(1)),
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('em').setPlaceholder('✏️ Sửa nội dung / 🧪 Xem thử…').addOptions(
        opt('✏️ Sửa tin chào (vào)', 'edit:join', 'Tiêu đề, nội dung, GIF/ảnh, màu, footer'),
        opt('✏️ Sửa tin tạm biệt (rời)', 'edit:leave', 'Tiêu đề, nội dung, GIF/ảnh, màu, footer'),
        opt('🧪 Xem thử tin chào', 'test:join', 'Gửi bản xem thử, chỉ mình bạn thấy'),
        opt('🧪 Xem thử tin tạm biệt', 'test:leave', 'Gửi bản xem thử, chỉ mình bạn thấy'),
      )),
  ];
}

/** Bảng sửa nội dung (hiện ngay trên điện thoại) */
function evModal(kind, guildId) {
  const c = evGet(guildId, kind);
  const D = EVENT_DEFAULT[kind];
  const input = (id, label, style, value, ph, max) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(false).setMaxLength(max).setPlaceholder(String(ph).slice(0, 100));
    if (value) t.setValue(String(value).slice(0, max));
    return new ActionRowBuilder().addComponents(t);
  };
  return new ModalBuilder()
    .setCustomId(kind === 'join' ? 'mj' : 'ml')
    .setTitle(kind === 'join' ? '✏️ Tin chào thành viên mới' : '✏️ Tin tạm biệt thành viên rời')
    .addComponents(
      input('t', 'Tiêu đề (để trống = mặc định)', TextInputStyle.Short, c.title, D.title, 200),
      input('d', 'Nội dung ({user} {name} {server} {count})', TextInputStyle.Paragraph, c.text, D.text, 1000),
      input('i', 'Link ảnh / GIF (mỗi dòng 1 link, random)', TextInputStyle.Paragraph, (c.images || []).join('\n'), 'https://media.giphy.com/media/.../giphy.gif', 1500),
      input('c', 'Màu viền hex (vd #FF5500)', TextInputStyle.Short, c.color, D.color, 7),
      input('f', 'Chân trang (footer)', TextInputStyle.Short, c.footer, D.footer, 200),
    );
}

async function evSetChannel(i, kind) {
  if (dbBusy()) return i.reply({ content: '⏳ Bot đang khởi động, thử lại sau vài giây nhé.', flags: MessageFlags.Ephemeral });
  evCfg(i.guildId, kind).ch = i.values?.[0];
  scheduleSave();
  return i.update(panelView(ctxOf(i), 'ev'));
}

async function evMenu(i) {
  const [act, kind] = String(i.values?.[0] || '').split(':');
  if (!EVENT_DEFAULT[kind]) return undefined;
  if (act === 'edit') return i.showModal(evModal(kind, i.guildId));
  return i.reply({ ...eventPayload(kind, sampleOf(i), i.guild), flags: MessageFlags.Ephemeral });
}

async function onModal(i) {
  if (i.customId !== 'mj' && i.customId !== 'ml') return;
  if (!(await gate(i))) return;
  if (dbBusy()) return i.reply({ content: '⏳ Bot đang khởi động, thử lại sau vài giây nhé.', flags: MessageFlags.Ephemeral });
  const kind = i.customId === 'mj' ? 'join' : 'leave';
  const get = (f) => (i.fields.getTextInputValue(f) || '').trim();
  const c = evCfg(i.guildId, kind);
  const set = (k, v) => { if (v) c[k] = v; else delete c[k]; };
  set('title', get('t'));
  set('text', get('d'));
  set('footer', get('f'));
  const imgs = parseImages(get('i'));
  if (imgs.length) c.images = imgs; else delete c.images;
  const col = get('c');
  const hex = parseHex(col);
  if (hex) c.color = hex; else delete c.color;
  scheduleSave();
  const warn = (col && !hex ? '\n⚠️ Màu không hợp lệ nên dùng màu mặc định.' : '') + (get('i') && !imgs.length ? '\n⚠️ Chưa có link ảnh hợp lệ (phải bắt đầu bằng https://).' : '');
  await i.reply({ content: `✅ Đã lưu tin **${EVENT_LABEL[kind]}**. Bản xem thử bên dưới:${warn}`, flags: MessageFlags.Ephemeral });
  return i.followUp({ ...eventPayload(kind, sampleOf(i), i.guild), flags: MessageFlags.Ephemeral });
}

/* ═════════════════════ LỆNH SLASH — VOICE / PANEL / CHỦ BOT ═════════════════════ */
const base = (name, desc) =>
  new SlashCommandBuilder().setName(name).setDescription(desc).setContexts(InteractionContextType.Guild);
const panelCmd = (name, desc, page) => ({
  data: base(name, desc).addBooleanOption((o) => o.setName('cong_khai').setDescription('Hiện cho cả kênh thấy (mặc định: chỉ mình bạn thấy)')),
  run: (i) => openPanel(i, page),
});

const commands = [
  /* ===== Admin / Chủ server ===== */
  panelCmd('menu', '🎛️ Mở bảng điều khiển (menu + nút bấm)', 'home'),

  {
    data: base('treo', '🚀 Đưa bot vào phòng voice và treo 24/7')
      .addChannelOption((o) => o.setName('phong').setDescription('Chọn phòng voice (bỏ trống = phòng bạn đang ngồi)').addChannelTypes(...voiceTypes))
      .addStringOption((o) => o.setName('channel_id').setDescription('Hoặc dán ID phòng voice'))
      .addIntegerOption((o) => o.setName('bot').setDescription('Chọn bot số mấy (bỏ trống = tự chọn bot rảnh)').setMinValue(1).setMaxValue(25)),
    async run(i) {
      await i.deferReply();
      const typed = i.options.getString('channel_id')?.trim();
      const channelId = i.options.getChannel('phong')?.id || typed || i.member?.voice?.channelId;
      if (!channelId) {
        return i.editReply({ embeds: [fail('CHƯA CHỌN PHÒNG', 'Chọn phòng ở ô `phong`, dán `channel_id`, hoặc vào 1 phòng voice rồi gõ lại `/treo`.')] });
      }
      const channel = await findChannel(channelId);
      const res = await treoChannel(channel, { owner: isOwner(i.user.id), guildId: i.guildId, botNo: i.options.getInteger('bot') });
      if (res.room) guildLog(i.guild, embed(COLORS.ok, '🎧 TREO PHÒNG', `<@${i.user.id}> đã treo **${esc(res.room.channelName)}** bằng \`${res.worker.id}\`.`));
      return i.editReply({ embeds: [res.error ? fail(...res.error) : successEmbed(res.room, res.worker)] });
    },
  },

  {
    data: base('thoat', '🛑 Cho bot rời phòng voice')
      .addChannelOption((o) => o.setName('phong').setDescription('Phòng cần rời (bỏ trống nếu server chỉ treo 1 phòng)').addChannelTypes(...voiceTypes))
      .addBooleanOption((o) => o.setName('tat_ca').setDescription('Rời hết mọi phòng đang treo trong server này')),
    async run(i) {
      const list = roomsIn(i.guildId);
      if (!list.length) return i.reply({ embeds: [fail('KHÔNG CÓ GÌ ĐỂ RỜI', 'Server này chưa treo phòng nào.')] });

      const picked = i.options.getChannel('phong');
      let targets;
      if (i.options.getBoolean('tat_ca')) {
        targets = list;
      } else if (picked) {
        const r = list.find((x) => x.channelId === picked.id);
        if (!r) return i.reply({ embeds: [fail('PHÒNG ĐÓ KHÔNG CÓ BOT TREO', 'Dùng `/status` để xem danh sách phòng đang treo.')] });
        targets = [r];
      } else if (list.length === 1) {
        targets = list;
      } else {
        const names = list.map((r) => `• **${esc(r.channelName)}**`).join('\n');
        return i.reply({ embeds: [fail('CHỌN PHÒNG CẦN RỜI', `Server đang treo ${list.length} phòng:\n${names}\n\nDùng ô \`phong\` hoặc \`tat_ca: true\`.`)] });
      }

      const names = targets.map((r) => `**${esc(r.channelName)}**`).join(', ');
      targets.forEach((r) => stopRoom(r));
      guildLog(i.guild, embed(COLORS.warn, '🛑 RỜI PHÒNG', `<@${i.user.id}> đã thu hồi bot khỏi: ${names}`));
      return i.reply({ embeds: [embed(COLORS.warn, '🛑 ĐÃ RỜI PHÒNG VOICE', `> Đã thu hồi bot khỏi: ${names}`)] });
    },
  },

  panelCmd('status', '📊 Xem các phòng đang treo ở server này', 'rooms'),
  panelCmd('system', '💻 Xem RAM, CPU, uptime của bot', 'system'),
  panelCmd('invite', '🔗 Lấy link mời các bot vào server', 'bots'),
  panelCmd('help', '📖 Hướng dẫn và danh sách lệnh', 'help'),

  {
    data: base('ping', '🏓 Đo độ trễ của bot'),
    async run(i) {
      const api = Math.max(0, Date.now() - i.createdTimestamp);
      const q = (ms) => (ms < 150 ? '🟢' : ms < 300 ? '🟡' : '🔴');
      const ws = workers.filter((w) => w.ready).map((w) => `${q(w.client.ws.ping)} ${esc(w.tag)}: \`${w.client.ws.ping}ms\``).join('\n');
      return i.reply({
        embeds: [embed(COLORS.info, '🏓 PONG!').addFields(
          { name: '⚡ Phản hồi API', value: `${q(api)} \`${api}ms\``, inline: true },
          { name: '📡 WebSocket', value: ws || '—', inline: true },
        )],
      });
    },
  },

  /* ===== Chỉ Chủ bot (người tạo app / OWNER_IDS) ===== */
  {
    ownerOnly: true,
    data: base('listtreo', '👑 [Chủ bot] Xem mọi phòng đang treo ở mọi server'),
    async run(i) {
      if (!rooms.size) return i.reply({ embeds: [embed(COLORS.warn, '💤 CHƯA TREO PHÒNG NÀO', 'Bot đang rảnh trên toàn hệ thống.')] });
      const all = [...rooms.values()];
      const lines = all.map((r, n) => `**${n + 1}.** \`${code(r.guildName)}\` › 🔊 \`${code(r.channelName)}\` — ${stateIcon(r)} \`${workers[r.workerIndex].id}\` · ${fmtDur(Date.now() - r.since)}`);
      const tail = PERSIST && persistOk
        ? '\n\n💾 Danh sách này **đã được tự lưu** — restart xong bot tự vào lại.'
        : `\n\n📌 Dán vào biến **AUTO_JOIN** để tự treo lại sau khi restart:\n\`\`\`${all.map((r) => r.channelId).join(',')}\`\`\``;
      return i.reply({ embeds: [embed(COLORS.vip, `👑 TOÀN BỘ PHÒNG ĐANG TREO (${all.length})`, lines.join('\n') + tail)] });
    },
  },

  {
    ownerOnly: true,
    data: base('servers', '🏰 [Chủ bot] Danh sách server bot đang ở'),
    async run(i) {
      const guilds = [...main.client.guilds.cache.values()];
      const lines = guilds.map((g) => `• **${esc(g.name)}** — \`${g.memberCount} thành viên\` · \`${roomsIn(g.id).length} phòng\``);
      return i.reply({ embeds: [embed(COLORS.warn, `🏰 DANH SÁCH SERVER (${guilds.length})`, lines.join('\n') || 'Chưa tham gia server nào.')] });
    },
  },

  {
    ownerOnly: true,
    data: base('broadcast', '📢 [Chủ bot] Gửi thông báo tới tất cả server')
      .addStringOption((o) => o.setName('noidung').setDescription('Nội dung thông báo').setRequired(true).setMaxLength(1500)),
    async run(i) {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const text = i.options.getString('noidung', true);
      const msg = embed(COLORS.warn, '📢 THÔNG BÁO TỪ CHỦ BOT', `> ${text}`).setFooter({ text: 'Broadcast • Treo Voice 24/7' });
      const need = [P.ViewChannel, P.SendMessages, P.EmbedLinks];
      let ok = 0;
      let bad = 0;
      for (const g of main.client.guilds.cache.values()) {
        try {
          const me = g.members.me;
          const ch = [g.systemChannel, ...g.channels.cache.filter((c) => c.type === ChannelType.GuildText).values()]
            .find((c) => c && c.permissionsFor(me)?.has(need));
          if (!ch) { bad++; continue; }
          await ch.send({ embeds: [msg] });
          ok++;
        } catch {
          bad++;
        }
        await sleep(700);
      }
      return i.editReply({ embeds: [embed(COLORS.ok, '✅ GỬI THÔNG BÁO XONG', `- Thành công: **${ok}** server\n- Thất bại / thiếu quyền: **${bad}** server`)] });
    },
  },

  {
    ownerOnly: true,
    data: base('log', '📜 [Chủ bot] Xem nhật ký hoạt động gần nhất')
      .addIntegerOption((o) => o.setName('so_dong').setDescription('Số dòng muốn xem (mặc định 15)').setMinValue(5).setMaxValue(40)),
    async run(i) {
      return i.reply({ embeds: [logsEmbed(i.options.getInteger('so_dong') ?? 15)], flags: MessageFlags.Ephemeral });
    },
  },

  {
    ownerOnly: true,
    data: base('restart', '🔄 [Chủ bot] Khởi động lại bot'),
    async run(i) {
      const note = PERSIST && persistOk ? 'Bot sẽ **tự khôi phục** các phòng đang treo.' : 'Chưa bật lưu trữ — nhớ đặt `DATA_CHANNEL_ID` hoặc `AUTO_JOIN` để bot tự vào lại phòng.';
      await i.reply({ embeds: [embed(COLORS.warn, '🔄 ĐANG KHỞI ĐỘNG LẠI', `Render sẽ bật bot lại sau ít phút.\n${note}`)] });
      setTimeout(() => shutdown(0), 1500);
    },
  },
];

/* ═════════════════════ LỆNH ĐIỀU HÀNH SERVER (như một chủ box) ═════════════════════ */
const reasonOf = (i, name = 'ly_do') => (i.options.getString(name) || 'Không có lý do').slice(0, 300);
const auditReason = (i, reason) => `${reason} — bởi ${i.user.tag}`.slice(0, 480);
const notReady = (i) => i.reply({ content: '⏳ Bot đang khởi động / nạp dữ liệu, thử lại sau vài giây nhé.', flags: MessageFlags.Ephemeral });
const nl = (s) => String(s).replace(/\\n/g, '\n'); // gõ \n trên điện thoại → xuống dòng
const errMsg = (e) => String(e?.rawError?.message || e?.message || e).slice(0, 200);

/** Kiểm tra bot / người dùng có được phép tác động lên `target` (GuildMember) không. Trả chuỗi lỗi hoặc null. */
function hierarchyError(i, target) {
  if (!target) return null;
  if (target.id === i.user.id) return 'Bạn không thể tự thực hiện lệnh này lên chính mình.';
  if (isBotId(target.id)) return 'Không thể thực hiện lệnh này lên bot.';
  if (target.id === i.guild.ownerId) return 'Không thể tác động lên **Chủ server**.';
  const bypass = i.guild.ownerId === i.user.id || isOwner(i.user.id);
  if (!bypass && i.member?.roles?.highest && i.member.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
    return 'Role của bạn không cao hơn role cao nhất của người đó.';
  }
  return null;
}

/** Tạo embed kết quả + gửi nhật ký. Trả embed để reply. */
function caseEmbed(i, color, title, user, reason, extra = []) {
  const e = embed(color, title).addFields(
    { name: '👤 Đối tượng', value: `<@${user.id}> \`${user.id}\``, inline: true },
    { name: '🛡️ Thực hiện bởi', value: `<@${i.user.id}>`, inline: true },
    { name: '📝 Lý do', value: reason.slice(0, 1000) },
    ...extra,
  );
  const av = user.displayAvatarURL?.({ size: 128 });
  if (av) e.setThumbnail(av);
  guildLog(i.guild, e);
  return e;
}

const dmUser = (user, text) =>
  user.send({ embeds: [embed(COLORS.warn, '📨 THÔNG BÁO TỪ SERVER', text)] }).catch(() => {});

const addWarn = (guildId, userId, by, reason) => {
  const list = ((db.warns[guildId] ??= {})[userId] ??= []);
  const w = { id: crypto.randomBytes(3).toString('hex'), by, reason, at: Date.now() };
  list.push(w);
  if (list.length > 50) list.shift();
  scheduleSave();
  return { warn: w, total: list.length };
};

commands.push(
  /* ───────── XỬ PHẠT ───────── */
  {
    data: base('kick', '👢 Đuổi thành viên khỏi server')
      .addUserOption((o) => o.setName('user').setDescription('Người cần kick').setRequired(true))
      .addStringOption((o) => o.setName('ly_do').setDescription('Lý do').setMaxLength(300)),
    async run(i) {
      const member = i.options.getMember('user');
      if (!member) return i.reply({ embeds: [fail('KHÔNG TÌM THẤY', 'Người này không ở trong server.')], flags: MessageFlags.Ephemeral });
      const err = hierarchyError(i, member) || (!member.kickable && 'Bot không đủ quyền / role bot thấp hơn người này.');
      if (err) return i.reply({ embeds: [fail('KHÔNG KICK ĐƯỢC', err)], flags: MessageFlags.Ephemeral });
      const reason = reasonOf(i);
      await dmUser(member.user, `Bạn đã bị **kick** khỏi **${esc(i.guild.name)}**.\nLý do: ${reason}`);
      await member.kick(auditReason(i, reason));
      return i.reply({ embeds: [caseEmbed(i, COLORS.warn, '👢 ĐÃ KICK', member.user, reason)] });
    },
  },

  {
    data: base('ban', '🔨 Cấm thành viên khỏi server')
      .addUserOption((o) => o.setName('user').setDescription('Người cần ban').setRequired(true))
      .addStringOption((o) => o.setName('ly_do').setDescription('Lý do').setMaxLength(300))
      .addIntegerOption((o) => o.setName('xoa_tin').setDescription('Xoá tin nhắn của họ trong N ngày gần nhất (0-7)').setMinValue(0).setMaxValue(7)),
    async run(i) {
      const user = i.options.getUser('user', true);
      const member = i.options.getMember('user');
      const err = hierarchyError(i, member) || (member && !member.bannable && 'Bot không đủ quyền / role bot thấp hơn người này.') ||
        (user.id === i.user.id && 'Bạn không thể tự ban mình.') || (isBotId(user.id) && 'Không thể ban bot.');
      if (err) return i.reply({ embeds: [fail('KHÔNG BAN ĐƯỢC', err)], flags: MessageFlags.Ephemeral });
      const reason = reasonOf(i);
      const days = i.options.getInteger('xoa_tin') ?? 0;
      await dmUser(user, `Bạn đã bị **ban** khỏi **${esc(i.guild.name)}**.\nLý do: ${reason}`);
      await i.guild.members.ban(user.id, { reason: auditReason(i, reason), deleteMessageSeconds: days * 86400 });
      return i.reply({ embeds: [caseEmbed(i, COLORS.err, '🔨 ĐÃ BAN', user, reason, days ? [{ name: '🧹 Xoá tin nhắn', value: `${days} ngày`, inline: true }] : [])] });
    },
  },

  {
    data: base('unban', '♻️ Gỡ ban theo ID người dùng')
      .addStringOption((o) => o.setName('user_id').setDescription('ID người cần gỡ ban').setRequired(true))
      .addStringOption((o) => o.setName('ly_do').setDescription('Lý do').setMaxLength(300)),
    async run(i) {
      const id = i.options.getString('user_id', true).trim();
      if (!/^\d{15,25}$/.test(id)) return i.reply({ embeds: [fail('ID KHÔNG HỢP LỆ', 'Hãy dán đúng ID người dùng (dãy số).')], flags: MessageFlags.Ephemeral });
      const reason = reasonOf(i);
      try {
        await i.guild.members.unban(id, auditReason(i, reason));
      } catch (e) {
        return i.reply({ embeds: [fail('KHÔNG GỠ BAN ĐƯỢC', e?.code === 10026 ? 'Người này không nằm trong danh sách ban.' : errMsg(e))], flags: MessageFlags.Ephemeral });
      }
      return i.reply({ embeds: [caseEmbed(i, COLORS.ok, '♻️ ĐÃ GỠ BAN', { id }, reason)] });
    },
  },

  {
    data: base('timeout', '🔇 Cấm chat tạm thời (timeout)')
      .addUserOption((o) => o.setName('user').setDescription('Người cần timeout').setRequired(true))
      .addIntegerOption((o) => o.setName('phut').setDescription('Số phút (1 - 40320 = 28 ngày)').setRequired(true).setMinValue(1).setMaxValue(40320))
      .addStringOption((o) => o.setName('ly_do').setDescription('Lý do').setMaxLength(300)),
    async run(i) {
      const member = i.options.getMember('user');
      if (!member) return i.reply({ embeds: [fail('KHÔNG TÌM THẤY', 'Người này không ở trong server.')], flags: MessageFlags.Ephemeral });
      const err = hierarchyError(i, member) || (!member.moderatable && 'Bot không đủ quyền / role bot thấp hơn người này.');
      if (err) return i.reply({ embeds: [fail('KHÔNG TIMEOUT ĐƯỢC', err)], flags: MessageFlags.Ephemeral });
      const reason = reasonOf(i);
      const phut = i.options.getInteger('phut', true);
      await member.timeout(phut * 60_000, auditReason(i, reason));
      dmUser(member.user, `Bạn bị **timeout ${phut} phút** ở **${esc(i.guild.name)}**.\nLý do: ${reason}`);
      return i.reply({ embeds: [caseEmbed(i, COLORS.warn, '🔇 ĐÃ TIMEOUT', member.user, reason, [{ name: '⏱️ Thời gian', value: `${phut} phút · hết ${ts(Date.now() + phut * 60_000)}`, inline: true }])] });
    },
  },

  {
    data: base('untimeout', '🔊 Gỡ timeout cho thành viên')
      .addUserOption((o) => o.setName('user').setDescription('Người cần gỡ timeout').setRequired(true)),
    async run(i) {
      const member = i.options.getMember('user');
      if (!member) return i.reply({ embeds: [fail('KHÔNG TÌM THẤY', 'Người này không ở trong server.')], flags: MessageFlags.Ephemeral });
      if (!member.moderatable) return i.reply({ embeds: [fail('KHÔNG GỠ ĐƯỢC', 'Bot không đủ quyền / role bot thấp hơn người này.')], flags: MessageFlags.Ephemeral });
      await member.timeout(null, auditReason(i, 'Gỡ timeout'));
      return i.reply({ embeds: [caseEmbed(i, COLORS.ok, '🔊 ĐÃ GỠ TIMEOUT', member.user, 'Gỡ timeout')] });
    },
  },

  {
    data: base('warn', '⚠️ Cảnh cáo thành viên (có lưu lại)')
      .addUserOption((o) => o.setName('user').setDescription('Người cần cảnh cáo').setRequired(true))
      .addStringOption((o) => o.setName('ly_do').setDescription('Lý do cảnh cáo').setRequired(true).setMaxLength(300)),
    async run(i) {
      if (dbBusy()) return notReady(i);
      const user = i.options.getUser('user', true);
      const member = i.options.getMember('user');
      const err = hierarchyError(i, member) || (isBotId(user.id) && 'Không thể cảnh cáo bot.') || (user.id === i.user.id && 'Không thể tự cảnh cáo mình.');
      if (err) return i.reply({ embeds: [fail('KHÔNG CẢNH CÁO ĐƯỢC', err)], flags: MessageFlags.Ephemeral });
      const reason = reasonOf(i);
      const { warn, total } = addWarn(i.guildId, user.id, i.user.id, reason);
      dmUser(user, `Bạn bị **cảnh cáo** ở **${esc(i.guild.name)}** (lần ${total}).\nLý do: ${reason}`);

      const limit = db.cfg[i.guildId]?.warnLimit || 0;
      const extra = [{ name: '📊 Tổng cảnh cáo', value: `\`${total}\`${limit ? ` / giới hạn \`${limit}\`` : ''}`, inline: true }, { name: '🆔 Mã', value: `\`${warn.id}\``, inline: true }];
      if (limit && total >= limit && member?.moderatable) {
        try {
          await member.timeout(60 * 60_000, auditReason(i, `Đủ ${limit} cảnh cáo`));
          extra.push({ name: '🔇 Tự động xử lý', value: `Đủ ${limit} lần → timeout 1 giờ` });
        } catch { /* bỏ qua */ }
      }
      const e = caseEmbed(i, COLORS.warn, '⚠️ ĐÃ CẢNH CÁO', user, reason, extra);
      if (!(PERSIST && persistOk)) e.setFooter({ text: 'Chưa bật lưu trữ (DATA_CHANNEL_ID) — cảnh cáo sẽ mất khi bot restart' });
      return i.reply({ embeds: [e] });
    },
  },

  {
    data: base('warnings', '📋 Xem danh sách cảnh cáo của thành viên')
      .addUserOption((o) => o.setName('user').setDescription('Người cần xem').setRequired(true)),
    async run(i) {
      const user = i.options.getUser('user', true);
      const list = db.warns[i.guildId]?.[user.id] || [];
      const lines = list.slice(-10).reverse().map((w) => `\`${w.id}\` · ${ts(w.at)} · bởi <@${w.by}>\n   ${esc(w.reason)}`);
      const e = embed(list.length ? COLORS.warn : COLORS.ok, `📋 CẢNH CÁO CỦA ${user.username?.toUpperCase?.() ?? user.id}`,
        lines.length ? lines.join('\n\n') : '✅ Người này chưa có cảnh cáo nào.')
        .addFields({ name: '📊 Tổng', value: `\`${list.length}\``, inline: true });
      return i.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
    },
  },

  {
    data: base('clearwarns', '🧽 Xoá cảnh cáo của thành viên')
      .addUserOption((o) => o.setName('user').setDescription('Người cần xoá cảnh cáo').setRequired(true))
      .addStringOption((o) => o.setName('ma').setDescription('Mã 1 cảnh cáo cụ thể (bỏ trống = xoá hết)').setMaxLength(12)),
    async run(i) {
      if (dbBusy()) return notReady(i);
      const user = i.options.getUser('user', true);
      const list = db.warns[i.guildId]?.[user.id] || [];
      const id = i.options.getString('ma')?.trim();
      if (!list.length) return i.reply({ embeds: [fail('KHÔNG CÓ GÌ ĐỂ XOÁ', 'Người này chưa có cảnh cáo nào.')], flags: MessageFlags.Ephemeral });
      let removed;
      if (id) {
        const idx = list.findIndex((w) => w.id === id);
        if (idx < 0) return i.reply({ embeds: [fail('KHÔNG THẤY MÃ', `Không có cảnh cáo mã \`${code(id, 12)}\`. Xem lại bằng \`/warnings\`.`)], flags: MessageFlags.Ephemeral });
        list.splice(idx, 1);
        removed = 1;
      } else {
        removed = list.length;
        delete db.warns[i.guildId][user.id];
      }
      scheduleSave();
      return i.reply({ embeds: [caseEmbed(i, COLORS.ok, '🧽 ĐÃ XOÁ CẢNH CÁO', user, `Xoá ${removed} cảnh cáo`)] });
    },
  },

  /* ───────── DỌN DẸP & KÊNH ───────── */
  {
    data: base('purge', '🧹 Xoá hàng loạt tin nhắn ở kênh này')
      .addIntegerOption((o) => o.setName('so_luong').setDescription('Số tin cần xoá (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
      .addUserOption((o) => o.setName('user').setDescription('Chỉ xoá tin của người này')),
    async run(i) {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const ch = i.channel;
      if (!ch?.bulkDelete) return i.editReply({ embeds: [fail('KHÔNG XOÁ ĐƯỢC', 'Kênh này không hỗ trợ xoá hàng loạt.')] });
      const n = i.options.getInteger('so_luong', true);
      const target = i.options.getUser('user');
      try {
        let deleted;
        if (target) {
          const recent = await ch.messages.fetch({ limit: 100 });
          const pick = [...recent.values()].filter((m) => m.author?.id === target.id).slice(0, n);
          deleted = await ch.bulkDelete(pick, true);
        } else {
          deleted = await ch.bulkDelete(n, true);
        }
        const count = deleted?.size ?? 0;
        guildLog(i.guild, embed(COLORS.warn, '🧹 PURGE', `<@${i.user.id}> đã xoá **${count}** tin ở <#${ch.id}>${target ? ` (của <@${target.id}>)` : ''}.`));
        return i.editReply({ embeds: [embed(COLORS.ok, '🧹 ĐÃ DỌN DẸP', `Đã xoá **${count}** tin nhắn.\n_Tin cũ hơn 14 ngày Discord không cho xoá hàng loạt._`)] });
      } catch (e) {
        return i.editReply({ embeds: [fail('KHÔNG XOÁ ĐƯỢC', `Bot cần quyền **Manage Messages** ở kênh này.\n${errMsg(e)}`)] });
      }
    },
  },

  {
    data: base('lock', '🔒 Khoá kênh (không cho @everyone chat)')
      .addChannelOption((o) => o.setName('kenh').setDescription('Kênh cần khoá (bỏ trống = kênh hiện tại)').addChannelTypes(...textTypes))
      .addStringOption((o) => o.setName('ly_do').setDescription('Lý do').setMaxLength(300)),
    async run(i) {
      const ch = i.options.getChannel('kenh') || i.channel;
      if (!ch?.permissionOverwrites) return i.reply({ embeds: [fail('KHÔNG KHOÁ ĐƯỢC', 'Kênh này không hỗ trợ khoá.')], flags: MessageFlags.Ephemeral });
      const reason = reasonOf(i);
      try {
        await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false }, { reason: auditReason(i, reason) });
      } catch (e) {
        return i.reply({ embeds: [fail('KHÔNG KHOÁ ĐƯỢC', `Bot cần quyền **Manage Channels**.\n${errMsg(e)}`)], flags: MessageFlags.Ephemeral });
      }
      guildLog(i.guild, embed(COLORS.warn, '🔒 KHOÁ KÊNH', `<@${i.user.id}> đã khoá <#${ch.id}>.\n📝 ${reason}`));
      return i.reply({ embeds: [embed(COLORS.warn, '🔒 ĐÃ KHOÁ KÊNH', `<#${ch.id}> đã bị khoá.\n📝 ${reason}`)] });
    },
  },

  {
    data: base('unlock', '🔓 Mở khoá kênh')
      .addChannelOption((o) => o.setName('kenh').setDescription('Kênh cần mở (bỏ trống = kênh hiện tại)').addChannelTypes(...textTypes)),
    async run(i) {
      const ch = i.options.getChannel('kenh') || i.channel;
      if (!ch?.permissionOverwrites) return i.reply({ embeds: [fail('KHÔNG MỞ ĐƯỢC', 'Kênh này không hỗ trợ.')], flags: MessageFlags.Ephemeral });
      try {
        await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null }, { reason: auditReason(i, 'Mở khoá kênh') });
      } catch (e) {
        return i.reply({ embeds: [fail('KHÔNG MỞ ĐƯỢC', `Bot cần quyền **Manage Channels**.\n${errMsg(e)}`)], flags: MessageFlags.Ephemeral });
      }
      guildLog(i.guild, embed(COLORS.ok, '🔓 MỞ KHOÁ KÊNH', `<@${i.user.id}> đã mở khoá <#${ch.id}>.`));
      return i.reply({ embeds: [embed(COLORS.ok, '🔓 ĐÃ MỞ KHOÁ', `<#${ch.id}> đã được mở lại.`)] });
    },
  },

  {
    data: base('slowmode', '🐢 Đặt chế độ chat chậm cho kênh')
      .addIntegerOption((o) => o.setName('giay').setDescription('Số giây giữa 2 tin (0 = tắt, tối đa 21600)').setRequired(true).setMinValue(0).setMaxValue(21600))
      .addChannelOption((o) => o.setName('kenh').setDescription('Kênh (bỏ trống = kênh hiện tại)').addChannelTypes(...textTypes)),
    async run(i) {
      const ch = i.options.getChannel('kenh') || i.channel;
      const giay = i.options.getInteger('giay', true);
      if (!ch?.setRateLimitPerUser) return i.reply({ embeds: [fail('KHÔNG ĐẶT ĐƯỢC', 'Kênh này không hỗ trợ slowmode.')], flags: MessageFlags.Ephemeral });
      try {
        await ch.setRateLimitPerUser(giay, auditReason(i, 'Slowmode'));
      } catch (e) {
        return i.reply({ embeds: [fail('KHÔNG ĐẶT ĐƯỢC', `Bot cần quyền **Manage Channels**.\n${errMsg(e)}`)], flags: MessageFlags.Ephemeral });
      }
      guildLog(i.guild, embed(COLORS.info, '🐢 SLOWMODE', `<@${i.user.id}> đặt slowmode **${giay}s** cho <#${ch.id}>.`));
      return i.reply({ embeds: [embed(COLORS.info, '🐢 SLOWMODE', giay ? `<#${ch.id}>: **${giay} giây** giữa mỗi tin nhắn.` : `Đã **tắt** slowmode ở <#${ch.id}>.`)] });
    },
  },

  /* ───────── QUẢN LÝ ───────── */
  {
    data: base('role', '🎭 Thêm / gỡ role cho thành viên')
      .addSubcommand((s) => s.setName('add').setDescription('Thêm role cho thành viên')
        .addUserOption((o) => o.setName('user').setDescription('Thành viên').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Role cần thêm').setRequired(true)))
      .addSubcommand((s) => s.setName('remove').setDescription('Gỡ role khỏi thành viên')
        .addUserOption((o) => o.setName('user').setDescription('Thành viên').setRequired(true))
        .addRoleOption((o) => o.setName('role').setDescription('Role cần gỡ').setRequired(true))),
    async run(i) {
      const sub = i.options.getSubcommand();
      const member = i.options.getMember('user');
      const role = i.options.getRole('role', true);
      if (!member) return i.reply({ embeds: [fail('KHÔNG TÌM THẤY', 'Người này không ở trong server.')], flags: MessageFlags.Ephemeral });
      const guildRole = i.guild.roles.cache.get(role.id);
      const bypass = i.guild.ownerId === i.user.id || isOwner(i.user.id);
      const err = (role.id === i.guildId && 'Không thể thao tác với @everyone.') ||
        (guildRole?.managed && 'Role này do bot / tích hợp quản lý, không gán tay được.') ||
        (guildRole && !guildRole.editable && 'Role này cao hơn (hoặc bằng) role cao nhất của bot.') ||
        (!bypass && guildRole && i.member?.roles?.highest && i.member.roles.highest.comparePositionTo(guildRole) <= 0 && 'Role này không thấp hơn role cao nhất của bạn.');
      if (err) return i.reply({ embeds: [fail('KHÔNG ĐỔI ĐƯỢC ROLE', err)], flags: MessageFlags.Ephemeral });
      try {
        if (sub === 'add') await member.roles.add(role.id, auditReason(i, 'Thêm role'));
        else await member.roles.remove(role.id, auditReason(i, 'Gỡ role'));
      } catch (e) {
        return i.reply({ embeds: [fail('KHÔNG ĐỔI ĐƯỢC ROLE', `Bot cần quyền **Manage Roles**.\n${errMsg(e)}`)], flags: MessageFlags.Ephemeral });
      }
      const title = sub === 'add' ? '🎭 ĐÃ THÊM ROLE' : '🎭 ĐÃ GỠ ROLE';
      return i.reply({ embeds: [caseEmbed(i, COLORS.info, title, member.user, `Role: <@&${role.id}>`)] });
    },
  },

  {
    data: base('nick', '✏️ Đổi biệt danh thành viên')
      .addUserOption((o) => o.setName('user').setDescription('Thành viên').setRequired(true))
      .addStringOption((o) => o.setName('nickname').setDescription('Biệt danh mới (bỏ trống = xoá)').setMaxLength(32)),
    async run(i) {
      const member = i.options.getMember('user');
      if (!member) return i.reply({ embeds: [fail('KHÔNG TÌM THẤY', 'Người này không ở trong server.')], flags: MessageFlags.Ephemeral });
      const err = hierarchyError(i, member) || (!member.manageable && 'Bot không đủ quyền / role bot thấp hơn người này.');
      if (err && member.id !== i.user.id) return i.reply({ embeds: [fail('KHÔNG ĐỔI ĐƯỢC', err)], flags: MessageFlags.Ephemeral });
      const nick = i.options.getString('nickname')?.trim() || null;
      try {
        await member.setNickname(nick, auditReason(i, 'Đổi nickname'));
      } catch (e) {
        return i.reply({ embeds: [fail('KHÔNG ĐỔI ĐƯỢC', `Bot cần quyền **Manage Nicknames**.\n${errMsg(e)}`)], flags: MessageFlags.Ephemeral });
      }
      return i.reply({ embeds: [caseEmbed(i, COLORS.info, '✏️ ĐÃ ĐỔI NICKNAME', member.user, nick ? `Nickname mới: ${esc(nick)}` : 'Đã xoá nickname')] });
    },
  },

  {
    data: base('say', '💬 Cho bot nhắn một tin vào kênh')
      .addStringOption((o) => o.setName('noidung').setDescription('Nội dung (gõ \\n để xuống dòng)').setRequired(true).setMaxLength(1800))
      .addChannelOption((o) => o.setName('kenh').setDescription('Kênh (bỏ trống = kênh hiện tại)').addChannelTypes(...textTypes)),
    async run(i) {
      const ch = i.options.getChannel('kenh') || i.channel;
      try {
        await ch.send({ content: nl(i.options.getString('noidung', true)), allowedMentions: { parse: [] } });
      } catch (e) {
        return i.reply({ embeds: [fail('KHÔNG GỬI ĐƯỢC', `Bot cần quyền gửi tin ở kênh đó.\n${errMsg(e)}`)], flags: MessageFlags.Ephemeral });
      }
      return i.reply({ content: `✅ Đã gửi vào <#${ch.id}>.`, flags: MessageFlags.Ephemeral });
    },
  },

  {
    data: base('announce', '📣 Đăng thông báo dạng embed đẹp')
      .addStringOption((o) => o.setName('tieu_de').setDescription('Tiêu đề').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('noidung').setDescription('Nội dung (gõ \\n để xuống dòng)').setRequired(true).setMaxLength(3000))
      .addChannelOption((o) => o.setName('kenh').setDescription('Kênh (bỏ trống = kênh hiện tại)').addChannelTypes(...textTypes))
      .addStringOption((o) => o.setName('mau').setDescription('Màu hex, ví dụ #FF5500 (mặc định xanh Discord)').setMaxLength(7))
      .addStringOption((o) => o.setName('anh').setDescription('Link ảnh (https://...)').setMaxLength(500))
      .addStringOption((o) => o.setName('ping').setDescription('Ping cả server?')
        .addChoices({ name: '@everyone', value: 'everyone' }, { name: '@here', value: 'here' })),
    async run(i) {
      const ch = i.options.getChannel('kenh') || i.channel;
      const color = /^#?[0-9a-f]{6}$/i.test(i.options.getString('mau') || '') ? `#${i.options.getString('mau').replace('#', '')}` : COLORS.info;
      const e = embed(color, i.options.getString('tieu_de', true), nl(i.options.getString('noidung', true)))
        .setFooter({ text: `Đăng bởi ${i.user.tag}` });
      const img = i.options.getString('anh');
      if (img && /^https:\/\/\S+$/i.test(img)) e.setImage(img);
      const ping = i.options.getString('ping');
      try {
        await ch.send({
          content: ping ? `@${ping}` : undefined,
          embeds: [e],
          allowedMentions: ping ? { parse: ['everyone'] } : { parse: [] },
        });
      } catch (err) {
        return i.reply({ embeds: [fail('KHÔNG ĐĂNG ĐƯỢC', `Bot cần quyền gửi tin / embed ở kênh đó.\n${errMsg(err)}`)], flags: MessageFlags.Ephemeral });
      }
      return i.reply({ content: `✅ Đã đăng thông báo vào <#${ch.id}>.`, flags: MessageFlags.Ephemeral });
    },
  },

  /* ───────── CẤU HÌNH ───────── */
  {
    data: base('setup', '⚙️ Cài đặt bot cho server (log, chào mừng, auto-role…)')
      .addSubcommand((s) => s.setName('logs').setDescription('Đặt kênh nhật ký (bỏ trống = tắt)')
        .addChannelOption((o) => o.setName('kenh').setDescription('Kênh nhật ký').addChannelTypes(...textTypes)))
      .addSubcommand((s) => s.setName('welcome').setDescription('Đặt kênh + lời chào thành viên mới (bỏ trống kênh = tắt)')
        .addChannelOption((o) => o.setName('kenh').setDescription('Kênh chào mừng').addChannelTypes(...textTypes))
        .addStringOption((o) => o.setName('noidung').setDescription('Lời chào: {user} {server} {count}').setMaxLength(500)))
      .addSubcommand((s) => s.setName('autorole').setDescription('Role tự gán cho thành viên mới (bỏ trống = tắt)')
        .addRoleOption((o) => o.setName('role').setDescription('Role tự động')))
      .addSubcommand((s) => s.setName('warnlimit').setDescription('Đủ N cảnh cáo → tự timeout 1 giờ (0 = tắt)')
        .addIntegerOption((o) => o.setName('so_lan').setDescription('Số cảnh cáo').setRequired(true).setMinValue(0).setMaxValue(20)))
      .addSubcommand((s) => s.setName('show').setDescription('Xem cài đặt hiện tại')),
    async run(i) {
      const sub = i.options.getSubcommand();
      if (sub !== 'show' && dbBusy()) return notReady(i);
      const c = cfgOf(i.guildId);
      let note = '';
      if (sub === 'logs') {
        const ch = i.options.getChannel('kenh');
        if (ch) c.log = ch.id; else delete c.log;
        note = ch ? `Kênh nhật ký: <#${ch.id}>` : 'Đã **tắt** kênh nhật ký.';
      } else if (sub === 'welcome') {
        const ch = i.options.getChannel('kenh');
        const msg = i.options.getString('noidung');
        const j = evCfg(i.guildId, 'join');
        if (ch) { j.ch = ch.id; if (msg) j.text = nl(msg); } else { delete j.ch; }
        note = ch ? `Kênh chào mừng: <#${ch.id}>\n💡 Muốn thêm GIF / ảnh / icon / tin tạm biệt → dùng \`/thongbao\` hoặc trang 🎉 trong \`/menu\`.` : 'Đã **tắt** lời chào.';
        if (ch && !ENABLE_MEMBERS) note += '\n⚠️ Cần bật **SERVER MEMBERS INTENT** trong Developer Portal rồi đặt biến `ENABLE_MEMBERS=1` thì bot mới chào được.';
      } else if (sub === 'autorole') {
        const role = i.options.getRole('role');
        const gr = role && i.guild.roles.cache.get(role.id);
        if (role && (role.id === i.guildId || gr?.managed)) {
          return i.reply({ embeds: [fail('ROLE KHÔNG HỢP LỆ', 'Không dùng @everyone / role của bot làm auto-role được.')], flags: MessageFlags.Ephemeral });
        }
        if (role) c.autorole = role.id; else delete c.autorole;
        note = role ? `Auto-role: <@&${role.id}>` : 'Đã **tắt** auto-role.';
        if (role && !ENABLE_MEMBERS) note += '\n⚠️ Cần bật **SERVER MEMBERS INTENT** + biến `ENABLE_MEMBERS=1` thì bot mới gán role được.';
      } else if (sub === 'warnlimit') {
        const n = i.options.getInteger('so_lan', true);
        if (n) c.warnLimit = n; else delete c.warnLimit;
        note = n ? `Đủ **${n}** cảnh cáo → tự timeout 1 giờ.` : 'Đã **tắt** tự xử lý theo số cảnh cáo.';
      } else {
        return i.reply({ embeds: [PAGES.cfg(ctxOf(i))], flags: MessageFlags.Ephemeral });
      }
      scheduleSave();
      return i.reply({ embeds: [embed(COLORS.ok, '⚙️ ĐÃ LƯU CÀI ĐẶT', note + noStoreNote())], flags: MessageFlags.Ephemeral });
    },
  },
);

/* ───────── AUTOMOD GỐC CỦA DISCORD (không cần intent nào) ───────── */
const AM = { SEND: 1, KEYWORD: 1, SPAM: 3, MENTION: 5, BLOCK: 1, ALERT: 2, TIMEOUT: 3 };
const AM_PREFIX = 'TreoBot • ';
const INVITE_RE = '(?i)(?:discord(?:app)?\\.com/invite|discord\\.gg)/[a-z0-9-]+';

async function amRules(guild) {
  const col = await guild.autoModerationRules.fetch();
  return [...col.values()].filter((r) => r.name.startsWith(AM_PREFIX));
}
async function amCreate(guild, name, triggerType, triggerMetadata, extraActions = []) {
  const actions = [{ type: AM.BLOCK, metadata: { customMessage: 'Tin nhắn bị chặn bởi AutoMod của server.' } }];
  const logId = db.cfg[guild.id]?.log;
  if (logId) actions.push({ type: AM.ALERT, metadata: { channel: logId } });
  actions.push(...extraActions);
  return guild.autoModerationRules.create({
    name: AM_PREFIX + name,
    eventType: AM.SEND,
    triggerType,
    ...(triggerMetadata ? { triggerMetadata } : {}),
    actions,
    enabled: true,
    reason: 'AutoMod bật bởi bot',
  });
}

commands.push({
  data: base('automod', '🤖 Bật AutoMod gốc của Discord (chống spam, link, mention…)')
    .addSubcommand((s) => s.setName('spam').setDescription('Chặn tin nhắn spam'))
    .addSubcommand((s) => s.setName('links').setDescription('Chặn link mời server khác (discord.gg…)'))
    .addSubcommand((s) => s.setName('mentions').setDescription('Chặn spam mention')
      .addIntegerOption((o) => o.setName('gioi_han').setDescription('Tối đa mention / tin (mặc định 5)').setMinValue(2).setMaxValue(50)))
    .addSubcommand((s) => s.setName('keywords').setDescription('Chặn từ khoá (cách nhau bằng dấu phẩy)')
      .addStringOption((o) => o.setName('danh_sach').setDescription('vd: lừa đảo, hack, nsfw').setRequired(true).setMaxLength(500)))
    .addSubcommand((s) => s.setName('xem').setDescription('Xem các luật AutoMod do bot tạo'))
    .addSubcommand((s) => s.setName('tat').setDescription('Xoá toàn bộ luật AutoMod do bot tạo')),
  async run(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = i.options.getSubcommand();
    const g = i.guild;
    try {
      const existing = await amRules(g);
      if (sub === 'xem') {
        const lines = existing.map((r) => `${r.enabled ? '🟢' : '⚪'} ${esc(r.name.slice(AM_PREFIX.length))}`);
        return i.editReply({ embeds: [embed(COLORS.info, '🤖 AUTOMOD', lines.join('\n') || '_Chưa có luật nào do bot tạo. Dùng `/automod spam` / `links` / `mentions` / `keywords`._')] });
      }
      if (sub === 'tat') {
        for (const r of existing) await r.delete('Tắt AutoMod bởi bot');
        return i.editReply({ embeds: [embed(COLORS.warn, '🤖 ĐÃ TẮT AUTOMOD', `Đã xoá **${existing.length}** luật do bot tạo.`)] });
      }
      const label = { spam: 'Chống spam', links: 'Chặn link mời', mentions: 'Chống spam mention', keywords: 'Chặn từ khoá' }[sub];
      if (sub !== 'keywords' && existing.some((r) => r.name === AM_PREFIX + label)) {
        return i.editReply({ embeds: [embed(COLORS.ok, '🤖 AUTOMOD', `Luật **${label}** đã bật sẵn rồi.`)] });
      }
      if (sub === 'spam') {
        await amCreate(g, label, AM.SPAM, null);
      } else if (sub === 'links') {
        await amCreate(g, label, AM.KEYWORD, { regexPatterns: [INVITE_RE] });
      } else if (sub === 'mentions') {
        const limit = i.options.getInteger('gioi_han') ?? 5;
        await amCreate(g, label, AM.MENTION, { mentionTotalLimit: limit, mentionRaidProtectionEnabled: true },
          [{ type: AM.TIMEOUT, metadata: { durationSeconds: 300 } }]);
      } else {
        const words = String(i.options.getString('danh_sach', true)).split(',').map((w) => w.trim()).filter(Boolean).slice(0, 100);
        if (!words.length) return i.editReply({ embeds: [fail('THIẾU TỪ KHOÁ', 'Nhập ít nhất 1 từ, cách nhau bằng dấu phẩy.')] });
        await amCreate(g, `${label} (${words.length})`, AM.KEYWORD, { keywordFilter: words });
      }
      guildLog(g, embed(COLORS.ok, '🤖 BẬT AUTOMOD', `<@${i.user.id}> đã bật luật **${label}**.`));
      return i.editReply({ embeds: [embed(COLORS.ok, '🤖 ĐÃ BẬT AUTOMOD', `Luật **${label}** đang hoạt động.\n_Cần quyền **Manage Server**; AutoMod do chính Discord thực thi nên không tốn tài nguyên bot._`)] });
    } catch (e) {
      return i.editReply({ embeds: [fail('KHÔNG BẬT ĐƯỢC AUTOMOD', `Bot cần quyền **Manage Server** (và **Moderate Members** nếu dùng timeout).\n${errMsg(e)}`)] });
    }
  },
});

/* ───────── THÔNG TIN ───────── */
commands.push(
  {
    data: base('userinfo', '👤 Xem thông tin một thành viên')
      .addUserOption((o) => o.setName('user').setDescription('Thành viên (bỏ trống = chính bạn)')),
    async run(i) {
      const user = i.options.getUser('user') || i.user;
      const member = i.options.getMember('user') || (user.id === i.user.id ? i.member : null);
      const warns = db.warns[i.guildId]?.[user.id]?.length || 0;
      const roles = member?.roles?.cache?.filter((r) => r.id !== i.guildId).sort((a, b) => b.position - a.position).map((r) => `<@&${r.id}>`).slice(0, 12) || [];
      const e = embed(member?.displayHexColor && member.displayHexColor !== '#000000' ? member.displayHexColor : COLORS.info, `👤 ${esc(user.username)}`)
        .addFields(
          { name: '🆔 ID', value: `\`${user.id}\``, inline: true },
          { name: '🤖 Loại', value: user.bot ? 'Bot' : 'Người', inline: true },
          { name: '📅 Tạo tài khoản', value: ts(user.createdTimestamp), inline: true },
        );
      if (member) {
        e.addFields(
          { name: '📥 Vào server', value: member.joinedTimestamp ? ts(member.joinedTimestamp) : '—', inline: true },
          { name: '🔇 Timeout', value: member.communicationDisabledUntilTimestamp > Date.now() ? `đến ${ts(member.communicationDisabledUntilTimestamp)}` : 'Không', inline: true },
          { name: '⚠️ Cảnh cáo', value: `\`${warns}\``, inline: true },
          { name: `🎭 Role (${roles.length})`, value: roles.length ? roles.join(' ') : '—' },
        );
      } else {
        e.addFields({ name: 'ℹ️ Ghi chú', value: 'Người này không ở trong server.' }, { name: '⚠️ Cảnh cáo', value: `\`${warns}\``, inline: true });
      }
      const av = user.displayAvatarURL?.({ size: 256 });
      if (av) e.setThumbnail(av);
      return i.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
    },
  },

  {
    data: base('serverinfo', '🏰 Xem thông tin server này'),
    async run(i) {
      const g = i.guild;
      const ch = g.channels.cache;
      const count = (types) => ch.filter((c) => types.includes(c.type)).size;
      const e = embed(COLORS.info, `🏰 ${esc(g.name)}`)
        .addFields(
          { name: '🆔 ID', value: `\`${g.id}\``, inline: true },
          { name: '👑 Chủ server', value: `<@${g.ownerId}>`, inline: true },
          { name: '📅 Tạo lúc', value: ts(g.createdTimestamp), inline: true },
          { name: '👥 Thành viên', value: `\`${g.memberCount}\``, inline: true },
          { name: '💬 Kênh chữ', value: `\`${count([ChannelType.GuildText, ChannelType.GuildAnnouncement])}\``, inline: true },
          { name: '🔊 Kênh voice', value: `\`${count([ChannelType.GuildVoice, ChannelType.GuildStageVoice])}\``, inline: true },
          { name: '🎭 Role', value: `\`${g.roles.cache.size}\``, inline: true },
          { name: '💎 Boost', value: `\`${g.premiumSubscriptionCount ?? 0}\` (cấp ${g.premiumTier ?? 0})`, inline: true },
          { name: '🎧 Bot đang treo', value: `\`${roomsIn(g.id).length}\` phòng`, inline: true },
        );
      const icon = g.iconURL?.({ size: 256 });
      if (icon) e.setThumbnail(icon);
      return i.reply({ embeds: [e] });
    },
  },

  {
    data: base('avatar', '🖼️ Xem ảnh đại diện')
      .addUserOption((o) => o.setName('user').setDescription('Thành viên (bỏ trống = chính bạn)')),
    async run(i) {
      const user = i.options.getUser('user') || i.user;
      const url = user.displayAvatarURL({ size: 1024 });
      return i.reply({ embeds: [embed(COLORS.info, `🖼️ ${esc(user.username)}`, `[Mở ảnh gốc](${url})`).setImage(url)] });
    },
  },
);

/* ───────── PHÂN QUYỀN: cho role / người được dùng bot ───────── */
commands.push({
  permCmd: true,
  data: base('quyen', '🔐 Cho role / người được dùng bot')
    .addSubcommand((s) => s.setName('them').setDescription('Cho 1 role được dùng mọi lệnh của bot')
      .addRoleOption((o) => o.setName('role').setDescription('Role được phép').setRequired(true)))
    .addSubcommand((s) => s.setName('go').setDescription('Gỡ quyền của 1 role')
      .addRoleOption((o) => o.setName('role').setDescription('Role cần gỡ').setRequired(true)))
    .addSubcommand((s) => s.setName('nguoi_them').setDescription('Cho riêng 1 người được dùng bot')
      .addUserOption((o) => o.setName('user').setDescription('Người được phép').setRequired(true)))
    .addSubcommand((s) => s.setName('nguoi_go').setDescription('Gỡ quyền của 1 người')
      .addUserOption((o) => o.setName('user').setDescription('Người cần gỡ').setRequired(true)))
    .addSubcommand((s) => s.setName('xem').setDescription('Xem ai đang được phép dùng bot ở server này'))
    .addSubcommand((s) => s.setName('serverchu').setDescription('[Chủ bot] Đặt server này là server chủ (Admin thường bị chặn)')
      .addBooleanOption((o) => o.setName('bat').setDescription('true = bật (mặc định), false = tắt'))),
  async run(i) {
    const sub = i.options.getSubcommand();
    const c = cfgOf(i.guildId);
    if (sub === 'xem') return i.reply({ embeds: [PAGES.perm(ctxOf(i))], flags: MessageFlags.Ephemeral });
    if (dbBusy()) return notReady(i);
    let note;
    if (sub === 'serverchu') {
      if (!isOwner(i.user.id)) return i.reply({ embeds: [fail('CHỈ CHỦ BOT', 'Chỉ **Chủ bot** mới đặt được server chủ.')], flags: MessageFlags.Ephemeral });
      const on = i.options.getBoolean('bat') ?? true;
      db.home = on ? i.guildId : (db.home === i.guildId ? null : db.home);
      note = on ? `🏠 **${esc(i.guild.name)}** là server chủ: chỉ **Chủ bot** và role / người được phép mới dùng được bot, Admin thường bị chặn.`
        : '🌍 Đã bỏ chế độ server chủ: Admin / Chủ server dùng bot bình thường.';
    } else if (sub === 'them' || sub === 'go') {
      const role = i.options.getRole('role', true);
      const gr = i.guild.roles.cache.get(role.id);
      if (role.id === i.guildId || gr?.managed) return i.reply({ embeds: [fail('ROLE KHÔNG HỢP LỆ', 'Không dùng @everyone / role của bot được.')], flags: MessageFlags.Ephemeral });
      c.allowRoles ??= [];
      if (sub === 'them') {
        if (c.allowRoles.length >= 20) return i.reply({ embeds: [fail('QUÁ NHIỀU ROLE', 'Tối đa 20 role được phép.')], flags: MessageFlags.Ephemeral });
        if (!c.allowRoles.includes(role.id)) c.allowRoles.push(role.id);
        note = `✅ Role <@&${role.id}> giờ được dùng bot.`;
      } else {
        c.allowRoles = c.allowRoles.filter((x) => x !== role.id);
        note = `🗑️ Đã gỡ quyền của <@&${role.id}>.`;
      }
    } else {
      const user = i.options.getUser('user', true);
      if (user.bot) return i.reply({ embeds: [fail('KHÔNG HỢP LỆ', 'Không cho bot khác dùng bot này.')], flags: MessageFlags.Ephemeral });
      c.allowUsers ??= [];
      if (sub === 'nguoi_them') {
        if (c.allowUsers.length >= 25) return i.reply({ embeds: [fail('QUÁ NHIỀU NGƯỜI', 'Tối đa 25 người được phép.')], flags: MessageFlags.Ephemeral });
        if (!c.allowUsers.includes(user.id)) c.allowUsers.push(user.id);
        note = `✅ <@${user.id}> giờ được dùng bot.`;
      } else {
        c.allowUsers = c.allowUsers.filter((x) => x !== user.id);
        note = `🗑️ Đã gỡ quyền của <@${user.id}>.`;
      }
    }
    scheduleSave();
    guildLog(i.guild, embed(COLORS.info, '🔐 ĐỔI PHÂN QUYỀN', `<@${i.user.id}>: ${note}`));
    return i.reply({ embeds: [embed(COLORS.ok, '🔐 ĐÃ LƯU PHÂN QUYỀN', note + noStoreNote())], flags: MessageFlags.Ephemeral });
  },
});

/* ───────── /thongbao: tin chào mừng / tạm biệt có GIF, ảnh, icon ───────── */
const LOAI = [{ name: 'Vào (chào mừng)', value: 'join' }, { name: 'Rời (tạm biệt)', value: 'leave' }];
const loaiOpt = (o) => o.setName('loai').setDescription('Tin chào (người vào) hay tin tạm biệt (người rời)').setRequired(true).addChoices(...LOAI);
const tbSub = (name, desc, extra) => (s) => {
  s.setName(name).setDescription(desc).addStringOption(loaiOpt);
  return extra ? extra(s) : s;
};

commands.push({
  data: base('thongbao', '🎉 Tin chào mừng / tạm biệt có GIF, ảnh, icon (chỉnh được)')
    .addSubcommand(tbSub('kenh', 'Đặt kênh gửi tin (bỏ trống = tắt)', (s) =>
      s.addChannelOption((o) => o.setName('kenh').setDescription('Kênh gửi tin').addChannelTypes(...textTypes))))
    .addSubcommand(tbSub('noidung', 'Đặt nội dung: {user} {name} {server} {count} {joined}', (s) =>
      s.addStringOption((o) => o.setName('text').setDescription('Nội dung (gõ \\n để xuống dòng)').setRequired(true).setMaxLength(1000))))
    .addSubcommand(tbSub('tieu_de', 'Đặt tiêu đề embed', (s) =>
      s.addStringOption((o) => o.setName('text').setDescription('Tiêu đề (có thể dùng biến)').setRequired(true).setMaxLength(200))))
    .addSubcommand(tbSub('anh', 'Đặt ảnh / GIF (nhiều link thì chọn ngẫu nhiên)', (s) =>
      s.addStringOption((o) => o.setName('links').setDescription('Link https, cách nhau bằng dấu cách / phẩy. Gõ xoa để xoá').setRequired(true).setMaxLength(1500))))
    .addSubcommand(tbSub('mau', 'Đặt màu viền embed', (s) =>
      s.addStringOption((o) => o.setName('hex').setDescription('Màu hex, ví dụ #FF5500').setRequired(true).setMaxLength(7))))
    .addSubcommand(tbSub('kieu', 'Đặt kiểu hiển thị tin', (s) =>
      s.addStringOption((o) => o.setName('kieu').setDescription('Kiểu hiển thị').setRequired(true)
        .addChoices({ name: 'Embed (đẹp, ảnh/GIF trong khung)', value: 'embed' }, { name: 'Chỉ chữ', value: 'text' }, { name: 'Chữ + link GIF (Discord tự hiện tenor/giphy)', value: 'link' }))))
    .addSubcommand(tbSub('avatar', 'Bật / tắt ảnh đại diện của người đó trong tin', (s) =>
      s.addBooleanOption((o) => o.setName('bat').setDescription('true = hiện avatar, false = ẩn').setRequired(true))))
    .addSubcommand(tbSub('react', 'Thả icon (emoji) vào tin, ví dụ 👋 🎉', (s) =>
      s.addStringOption((o) => o.setName('emoji').setDescription('Tối đa 3 emoji, cách nhau bằng dấu cách (bỏ trống = xoá)').setMaxLength(100))))
    .addSubcommand((s) => s.setName('dm').setDescription('Nhắn riêng lời chào cho người mới vào server')
      .addBooleanOption((o) => o.setName('bat').setDescription('true = bật, false = tắt').setRequired(true)))
    .addSubcommand(tbSub('thu', 'Xem thử tin (chỉ mình bạn thấy)'))
    .addSubcommand(tbSub('reset', 'Đặt lại tin về mặc định'))
    .addSubcommand((s) => s.setName('xem').setDescription('Xem cấu hình tin chào / tạm biệt')),
  async run(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'xem') return i.reply({ embeds: [PAGES.ev(ctxOf(i))], flags: MessageFlags.Ephemeral });
    const kind = i.options.getString('loai');
    if (sub === 'thu') return i.reply({ ...eventPayload(kind, sampleOf(i), i.guild), flags: MessageFlags.Ephemeral });
    if (dbBusy()) return notReady(i);

    let note;
    if (sub === 'dm') {
      const on = i.options.getBoolean('bat', true);
      const c = evCfg(i.guildId, 'join');
      if (on) c.dm = true; else delete c.dm;
      note = on ? '✉️ Người mới vào sẽ được **nhắn riêng** lời chào.' : '✉️ Đã tắt nhắn riêng.';
    } else {
      const c = evCfg(i.guildId, kind);
      const label = EVENT_LABEL[kind];
      if (sub === 'kenh') {
        const ch = i.options.getChannel('kenh');
        if (ch) c.ch = ch.id; else delete c.ch;
        note = ch ? `Tin **${label}** sẽ gửi vào <#${ch.id}>.` : `Đã **tắt** tin ${label}.`;
      } else if (sub === 'noidung') {
        c.text = nl(i.options.getString('text', true));
        note = `Đã đổi nội dung tin **${label}**.`;
      } else if (sub === 'tieu_de') {
        c.title = i.options.getString('text', true).trim();
        note = `Đã đổi tiêu đề tin **${label}**.`;
      } else if (sub === 'anh') {
        const raw = i.options.getString('links', true);
        if (/^(xoa|xóa|none|off)$/i.test(raw.trim())) { delete c.images; note = `Đã xoá ảnh / GIF của tin **${label}**.`; }
        else {
          const imgs = parseImages(raw);
          if (!imgs.length) return i.reply({ embeds: [fail('LINK KHÔNG HỢP LỆ', 'Link phải bắt đầu bằng `https://`. Dán link GIF trực tiếp (.gif) từ Giphy / Tenor / Imgur.')], flags: MessageFlags.Ephemeral });
          c.images = imgs;
          note = `Đã lưu **${imgs.length}** ảnh / GIF cho tin **${label}** (nhiều link sẽ chọn ngẫu nhiên).`;
        }
      } else if (sub === 'mau') {
        const hex = parseHex(i.options.getString('hex', true));
        if (!hex) return i.reply({ embeds: [fail('MÀU KHÔNG HỢP LỆ', 'Nhập dạng `#FF5500`.')], flags: MessageFlags.Ephemeral });
        c.color = hex;
        note = `Đã đổi màu tin **${label}** thành \`${hex}\`.`;
      } else if (sub === 'kieu') {
        c.style = i.options.getString('kieu', true);
        note = `Kiểu hiển thị tin **${label}**: \`${c.style}\`.`;
      } else if (sub === 'avatar') {
        c.avatar = i.options.getBoolean('bat', true);
        note = c.avatar ? 'Sẽ hiện avatar của người đó.' : 'Đã **ẩn** avatar.';
      } else if (sub === 'react') {
        const list = String(i.options.getString('emoji') || '').split(/\s+/).filter(Boolean).slice(0, 3);
        if (list.length) c.react = list; else delete c.react;
        note = list.length ? `Bot sẽ thả ${list.join(' ')} vào tin **${label}**.` : 'Đã xoá icon react.';
      } else {
        delete db.cfg[i.guildId][kind];
        note = `Đã đặt lại tin **${label}** về mặc định.`;
      }
    }
    scheduleSave();
    if (!ENABLE_MEMBERS) note += '\n⚠️ Cần bật **SERVER MEMBERS INTENT** trong Developer Portal + đặt biến `ENABLE_MEMBERS=1` thì bot mới tự gửi khi có người vào / rời.';
    return i.reply({ embeds: [embed(COLORS.ok, '🎉 ĐÃ LƯU', note + noStoreNote())], flags: MessageFlags.Ephemeral });
  },
});

/* ═════════════════════ XỬ LÝ INTERACTION ═════════════════════ */
const commandMap = new Map(commands.map((c) => [c.data.name, c]));

async function onCommand(i) {
  const cmd = commandMap.get(i.commandName);
  if (!cmd) return;
  if (!i.inGuild()) {
    await i.reply({ content: '❌ Chỉ dùng trong server nhé.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return;
  }
  if (!(await gate(i, { ownerOnly: Boolean(cmd.ownerOnly), permCmd: Boolean(cmd.permCmd) }))) return;
  try {
    await cmd.run(i);
  } catch (err) {
    log.error(`💥 Lỗi lệnh /${i.commandName}:`, err);
    const payload = { embeds: [fail('LỖI NỘI BỘ', `Có lỗi xảy ra: ${errMsg(err)}`)] };
    if (i.deferred || i.replied) await i.editReply(payload).catch(() => {});
    else await i.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {});
  }
}

function attachInteractions(client) {
  client.on(Events.InteractionCreate, async (i) => {
    try {
      if (i.isChatInputCommand()) await onCommand(i);
      else if (i.isButton() || i.isStringSelectMenu() || i.isChannelSelectMenu() || i.isRoleSelectMenu()) await onComponent(i);
      else if (i.isModalSubmit()) await onModal(i);
    } catch (err) {
      log.error('💥 Lỗi xử lý interaction:', err);
    }
  });
}

/* ═════════ CHÀO MỪNG / AUTO-ROLE / NHẬT KÝ RỜI SERVER (cần ENABLE_MEMBERS=1) ═════════ */
function attachMemberEvents(client) {
  client.on(Events.GuildMemberAdd, async (m) => {
    try {
      const c = db.cfg[m.guild.id];
      if (c?.autorole) {
        const role = m.guild.roles.cache.get(c.autorole);
        if (role?.editable) await m.roles.add(role, 'Auto-role').catch((e) => log.warn(`⚠️ Auto-role lỗi: ${errMsg(e)}`));
      }
      await sendEvent('join', m, m.guild);
      if (evGet(m.guild.id, 'join').dm) await m.send(eventPayload('join', m, m.guild)).catch(() => {});
      guildLog(m.guild, embed(COLORS.ok, '📥 THÀNH VIÊN VÀO', `<@${m.id}> \`${m.id}\` đã tham gia server.`));
    } catch (e) {
      log.warn(`⚠️ Lỗi sự kiện thành viên mới: ${errMsg(e)}`);
    }
  });
  client.on(Events.GuildMemberRemove, async (m) => {
    try {
      await sendEvent('leave', m, m.guild);
      guildLog(m.guild, embed(COLORS.warn, '📤 THÀNH VIÊN RỜI', `<@${m.id}> \`${m.id}\` đã rời / bị đuổi khỏi server.`));
    } catch (e) {
      log.warn(`⚠️ Lỗi sự kiện thành viên rời: ${errMsg(e)}`);
    }
  });
}

/* ═════════════════════ KHỞI ĐỘNG ═════════════════════ */
function startWorker(w) {
  return new Promise((resolve) => {
    w.client.once(Events.ClientReady, (c) => {
      w.ready = true;
      w.tag = c.user.tag;
      log.info(`✅ [${w.id}] đăng nhập: ${c.user.tag}`);
      resolve(true);
    });
    w.client.on(Events.Error, (e) => log.error(`⚠️ [${w.id}] client error: ${e.message}`));
    w.client.on(Events.ShardDisconnect, (ev) => log.warn(`📴 [${w.id}] gateway ngắt (mã ${ev?.code ?? '?'}) — đang tự nối lại`));
    w.client.on(Events.ShardResume, () => log.info(`📶 [${w.id}] gateway đã nối lại`));
    w.client.login(w.token).catch((e) => {
      log.error(`🔥 [${w.id}] LỖI LOGIN: ${e.message}${/intent/i.test(e.message) ? ' → bật SERVER MEMBERS INTENT trong Developer Portal hoặc xoá biến ENABLE_MEMBERS' : ''}`);
      resolve(false);
    });
  });
}

async function registerCommands() {
  try {
    const rest = new REST({ version: '10' }).setToken(main.token);
    await rest.put(Routes.applicationCommands(main.client.user.id), { body: commands.map((c) => c.data.toJSON()) });
    log.info(`✅ Đã đăng ký ${commands.length} lệnh slash.`);
  } catch (e) {
    log.error('🔥 Lỗi đăng ký lệnh:', e);
  }
}

async function loadOwners() {
  try {
    const app = await main.client.application.fetch();
    const o = app.owner;
    if (o?.members) for (const m of o.members.values()) ownerIds.add(m.user?.id ?? m.id); // app thuộc Team
    else if (o?.id) ownerIds.add(o.id);
  } catch (e) {
    log.warn(`⚠️ Không lấy được chủ app: ${e.message}`);
  }
  if (!ownerIds.size) log.warn('⚠️ Chưa xác định được Chủ bot → /listtreo /servers /broadcast /log /restart bị khoá. Đặt OWNER_IDS=<id của bạn>.');
  else log.info(`👑 Chủ bot: ${[...ownerIds].join(', ')}`);
}

async function restoreOne(id, botId) {
  try {
    let ch = null;
    for (let t = 0; t < 2 && !ch; t++) {
      ch = await findChannel(id);
      if (!ch && t === 0) await sleep(1500); // thử lại 1 lần phòng khi Discord chập chờn
    }
    if (!ch || !ch.isVoiceBased()) return log.warn(`⚠️ Khôi phục: không thấy phòng voice ${id} → bỏ qua`);
    if (roomAt(ch.id)) return undefined;
    const usable = (w) => w && w.ready && w.client.guilds.cache.has(ch.guildId) && !rooms.has(keyOf(w, ch.guildId));
    const pref = botId ? workers.find((w) => w.ready && w.client.user.id === botId) : null;
    const w = usable(pref) ? pref : freeWorker(ch.guildId);
    if (!w) return log.warn(`⚠️ Khôi phục: hết bot rảnh ở server "${ch.guild?.name}" (phòng ${ch.name})`);
    await addRoom(w, ch, { keepOnFail: true });
    return log.info(`🎧 Khôi phục: ${w.id} → ${ch.guild?.name} › ${ch.name}`);
  } catch (e) {
    return log.error(`⚠️ Khôi phục ${id} lỗi: ${e.message}`);
  }
}

async function restoreRooms(saved) {
  const wanted = new Map(AUTO_JOIN_IDS.map((id) => [id, null]));
  for (const e of saved) if (e?.c && !wanted.has(e.c)) wanted.set(e.c, e.b || null);
  if (!wanted.size) return;
  log.info(`♻️ Khôi phục ${wanted.size} phòng…`);
  const entries = [...wanted.entries()];
  for (let n = 0; n < entries.length; n += 3) {
    await Promise.all(entries.slice(n, n + 3).map(([id, botId]) => restoreOne(id, botId)));
    await sleep(1000);
  }
}

async function boot() {
  log.info(`🚀 Treo Voice v${VERSION} · Node ${process.version} · discord.js ${DJS_VERSION}`);
  log.info(`🔍 Token: ${workers.length} ${workers.length ? '✅' : '❌ (thiếu TOKEN_1)'} · lưu trữ: ${PERSIST ? 'kênh Discord' : AUTO_JOIN_IDS.length ? 'AUTO_JOIN' : 'chưa bật'} · intent thành viên: ${ENABLE_MEMBERS ? 'bật' : 'tắt'} · dashboard: ${DASH_KEY ? 'có khoá' : 'công khai (chỉ số liệu chung)'}`);
  if (!crypto.getCiphers().includes('aes-256-gcm')) log.warn('⚠️ Node này thiếu aes-256-gcm — voice có thể lỗi (cài thêm libsodium-wrappers).');
  if (!workers.length) {
    log.error('🔥 NGUY HIỂM: Thiếu TOKEN_1! Vào Render › Environment thêm biến TOKEN_1 (token bot) rồi deploy lại.');
    return;
  }

  attachInteractions(main.client);
  if (ENABLE_MEMBERS) attachMemberEvents(main.client);
  await Promise.all(workers.map(startWorker));
  if (!main.ready) {
    log.error('🔥 Bot chính (TOKEN_1) đăng nhập thất bại — kiểm tra lại token. Web server vẫn chạy để bạn xem log.');
    return;
  }

  await registerCommands();
  await loadOwners();
  setInterval(watchdog, WATCHDOG_MS);
  setInterval(() => log.info(`💓 ${rooms.size} phòng · ${workers.filter((w) => w.ready).length}/${workers.length} bot · RAM ${mb(process.memoryUsage().rss)}MB · uptime ${fmtDur(Date.now() - BOOT_TIME)}`), 30 * 60 * 1000);
  updatePresence(true);
  log.info('🎛️ Sẵn sàng nhận lệnh. Chờ bản cũ tắt hẳn rồi nạp dữ liệu + khôi phục phòng…');

  await sleep(RESTORE_DELAY_MS);
  const saved = await dbLoad();
  await restoreRooms(saved);
  stateReady = true;
  scheduleSave();
  log.info(`✅ Hoàn tất khởi động: ${rooms.size} phòng đang treo.`);
}

/* ═════════════════════ WEB: DASHBOARD + API ═════════════════════ */
const hits = new Map();
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?').split(',')[0].trim();
function limited(ip) {
  const now = Date.now();
  let h = hits.get(ip);
  if (!h || h.reset < now) h = { n: 0, reset: now + 60_000 };
  h.n += 1;
  hits.set(ip, h);
  return h.n > 120;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
}, 60_000).unref();

function keyOk(url) {
  if (!DASH_KEY) return false;
  const a = Buffer.from(url.searchParams.get('key') || '');
  const b = Buffer.from(DASH_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function snapshot(detailed) {
  const h = health();
  const data = {
    status: h.level === 'down' ? 'offline' : h.level === 'warn' ? 'degraded' : 'online',
    active_connections: rooms.size,
    live_connections: h.live,
    bots_online: h.botsUp,
    bots_total: h.botsTotal,
    uptime: Math.round(process.uptime()),
    memory_usage: Number((process.memoryUsage().rss / 1048576).toFixed(1)),
    memory_limit: mb(memLimit()),
    ping: main?.ready ? main.client.ws.ping : null,
    node: process.version,
    version: VERSION,
  };
  if (detailed) {
    data.rooms = [...rooms.values()].map((r) => ({
      server: r.guildName,
      room: r.channelName,
      bot: workers[r.workerIndex].tag,
      online: isLive(r),
      since: r.since,
    }));
  }
  return data;
}

function dashboardHtml(nonce) {
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#5865f2">
<title>🎧 Treo Voice 24/7</title>
<style nonce="${nonce}">
:root{color-scheme:light dark;--bg:#f3f5fb;--card:#fff;--tx:#0f172a;--mu:#64748b;--bd:#e3e8f2;--ac:#5865f2}
@media (prefers-color-scheme:dark){:root{--bg:#0a0f1e;--card:#121a30;--tx:#e8edf7;--mu:#8e9ab5;--bd:#223052}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px 16px 40px}
.wrap{max-width:860px;margin:0 auto}
.hero{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:22px;border-radius:20px;color:#fff;background:linear-gradient(135deg,#5865f2,#8b5cf6 55%,#ec4899);box-shadow:0 10px 30px rgba(88,101,242,.35)}
.hero h1{margin:0;font-size:24px}.hero p{margin:4px 0 0;opacity:.9;font-size:13px}
.pill{padding:6px 14px;border-radius:999px;font-weight:600;font-size:13px;background:rgba(255,255,255,.22)}
.pill.ok{background:#16a34a}.pill.wn{background:#d97706}.pill.er{background:#dc2626}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:16px 0}
.card{background:var(--card);border:1px solid var(--bd);border-radius:16px;padding:16px}
.card span{display:block;color:var(--mu);font-size:12px;text-transform:uppercase;letter-spacing:.06em}
.card b{display:block;font-size:24px;margin-top:4px}
.bar{display:block;height:6px;border-radius:99px;background:var(--bd);margin-top:10px;overflow:hidden}
.bar u{display:block;height:100%;width:0;background:var(--ac);transition:width .6s}
h2{margin:0 0 6px;font-size:16px}
ul{list-style:none;margin:0;padding:0}
li{display:flex;flex-direction:column;gap:2px;padding:10px 0;border-top:1px solid var(--bd)}
li:first-child{border-top:0}li span{color:var(--mu);font-size:13px}
footer{margin-top:18px;text-align:center;color:var(--mu);font-size:12px}
</style></head>
<body><main class="wrap">
<header class="hero"><div><h1>🎧 Treo Voice 24/7</h1><p id="sub">Đang tải…</p></div><span id="pill" class="pill">…</span></header>
<section class="grid">
<div class="card"><span>Phòng đang treo</span><b id="rooms">–</b></div>
<div class="card"><span>Bot online</span><b id="bots">–</b></div>
<div class="card"><span>Uptime</span><b id="up">–</b></div>
<div class="card"><span>RAM</span><b id="ram">–</b><i class="bar"><u id="ramb"></u></i></div>
</section>
<section id="list" class="card" hidden><h2>Phòng đang treo</h2><ul id="ul"></ul></section>
<footer id="ft"></footer>
</main>
<script nonce="${nonce}">
(function(){
var $=function(id){return document.getElementById(id)};
function fmt(s){s=Math.floor(s);var d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);return (d?d+'d ':'')+((d||h)?h+'h ':'')+m+'m'}
async function tick(){
 var pill=$('pill');
 try{
  var r=await fetch('/api/status'+location.search,{cache:'no-store'});
  var j=await r.json(),st=j.status;
  pill.textContent=st==='online'?'● Online':st==='degraded'?'● Đang nối lại':'● Offline';
  pill.className='pill '+(st==='online'?'ok':st==='degraded'?'wn':'er');
  $('rooms').textContent=j.live_connections+'/'+j.active_connections;
  $('bots').textContent=j.bots_online+'/'+j.bots_total;
  $('up').textContent=fmt(j.uptime);
  $('ram').textContent=Math.round(j.memory_usage)+' / '+j.memory_limit+' MB';
  $('ramb').style.width=Math.min(100,Math.round(j.memory_usage/j.memory_limit*100))+'%';
  $('sub').textContent='Node '+j.node+' • v'+j.version+(j.ping!=null?' • ping '+j.ping+'ms':'');
  if(Array.isArray(j.rooms)){
   $('list').hidden=false;var ul=$('ul');ul.textContent='';
   if(!j.rooms.length){var e=document.createElement('li');e.textContent='Chưa treo phòng nào';ul.appendChild(e)}
   j.rooms.forEach(function(x){var li=document.createElement('li'),a=document.createElement('b'),b=document.createElement('span');
    a.textContent=(x.online?'🟢 ':'🟠 ')+x.room;b.textContent=x.server+' • '+x.bot+' • '+fmt((Date.now()-x.since)/1000);
    li.appendChild(a);li.appendChild(b);ul.appendChild(li)});
  }
  $('ft').textContent='Cập nhật lúc '+new Date().toLocaleTimeString();
 }catch(e){pill.textContent='● Mất kết nối';pill.className='pill er'}
}
tick();setInterval(tick,5000);
})();
</script></body></html>`;
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const isHead = req.method === 'HEAD';
    const send = (code, type, body, extra = {}) => {
      res.writeHead(code, {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        ...extra,
      });
      res.end(isHead ? undefined : body);
    };
    if (req.method !== 'GET' && !isHead) return send(405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET, HEAD' });
    if (limited(clientIp(req))) return send(429, 'text/plain; charset=utf-8', 'Too Many Requests', { 'Retry-After': '60' });

    switch (url.pathname) {
      case '/health':
        return send(200, 'text/plain; charset=utf-8', 'ok');
      case '/robots.txt':
        return send(200, 'text/plain; charset=utf-8', 'User-agent: *\nDisallow: /\n');
      case '/api/status':
        return send(200, 'application/json; charset=utf-8', JSON.stringify(snapshot(keyOk(url))));
      case '/': {
        const nonce = crypto.randomBytes(16).toString('base64');
        return send(200, 'text/html; charset=utf-8', dashboardHtml(nonce), {
          'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
          'X-Frame-Options': 'DENY',
        });
      }
      default:
        return send(404, 'text/plain; charset=utf-8', 'Not Found');
    }
  } catch (e) {
    log.error('🌐 Web lỗi:', e);
    try { res.writeHead(500); res.end(); } catch { /* bỏ qua */ }
    return undefined;
  }
});
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.on('error', (e) => log.error(`🌐 Web server lỗi: ${e.message}`));
server.listen(PORT, '0.0.0.0', () => log.info(`🌐 Web server chạy ở cổng ${PORT}`));

// Render free ngủ sau 15 phút không có request → tự gọi chính mình 5 phút/lần
if (SELF_URL) {
  setInterval(() => {
    fetch(`${SELF_URL}/health`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.text()).catch(() => {});
  }, 5 * 60 * 1000);
  log.info(`🔔 Tự ping giữ thức: ${SELF_URL}/health`);
}

/* ═════════════════════ TẮT MÁY / LỖI VẶT ═════════════════════ */
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true; // chặn ghi dữ liệu → danh sách phòng được giữ nguyên để khôi phục
  log.info('🛑 Đang tắt bot (danh sách phòng được giữ để tự khôi phục)…');
  setTimeout(() => process.exit(code), 5000).unref();
  for (const r of [...rooms.values()]) {
    r.stopped = true;
    dropConnection(r);
  }
  rooms.clear();
  try { server.close(); } catch { /* bỏ qua */ }
  await sleep(500);
  for (const w of workers) {
    try { await w.client.destroy(); } catch { /* bỏ qua */ }
  }
  process.exit(code);
}
process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));
process.on('unhandledRejection', (e) => log.error('⚠️ unhandledRejection:', e));
process.on('uncaughtException', (e) => log.error('⚠️ uncaughtException:', e));

boot().catch((e) => log.error('🔥 Lỗi khởi động:', e));
