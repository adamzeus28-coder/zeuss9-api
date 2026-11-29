const express = require("express");

// Bảo vệ: fetch chỉ có sẵn từ Node.js 18 trở lên
if (typeof fetch !== "function") {
  console.error(
    "[LỖI] Node.js của bạn quá cũ (cần >= 18 vì server dùng fetch). Hãy nâng cấp Node.js rồi chạy lại."
  );
  process.exit(1);
}

let cron = null;
try {
  cron = require("node-cron");
} catch (e) {}

let cors = null;
try {
  cors = require("cors");
} catch (e) {}

const fs = require("fs");
const path = require("path");

const app = express();
if (cors) {
  app.use(cors());
} else {
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") return res.sendStatus(200);
    next();
  });
}
app.use(express.json());
app.set("json spaces", 2);

const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";

const ZEUSS_META = {
  brand: "ZeusS",
  admin: "@cskhzeuss9",
  hometown: "HA NOI",
  address: "Thành phố HÀ NỘI",
  channels: {
    shareToolFree: "https://t.me/sharedofreejoyboy",
    chatChannel: "https://t.me/hethongjoyboy36",
    notifyChannel: "https://t.me/kenhthongbao36",
  },
};

const ALGO_VERSION = "v8.1_zeuss_history_adaptive";

const API_URL =
  process.env.API_URL ||
  "https://wtxmd52.tele68.com/v1/txmd5/sessions?cp=R&cl=R&pf=web&at=4d3971b6956a5309f02b8bf55c093399";

const DATA_DIR = process.env.DATA_DIR || __dirname;
const HISTORY_FILE = path.join(DATA_DIR, "predict_history.json");
const SESSIONS_CACHE_FILE = path.join(DATA_DIR, "sessions_cache.json");

const MAX_HISTORY = 2000;
const VIEW_LIMIT = 50;

const toLabel = (r) => (r === "TAI" ? "tài" : "xỉu");
const opp = (r) => (r === "TAI" ? "XIU" : "TAI");

// ═══════════════ XỬ LÝ LỖI TRÁNH CRASH ═══════════════
process.on("uncaughtException", (err) =>
  console.error("[Uncaught Exception]", err.message)
);
process.on("unhandledRejection", (reason) =>
  console.error("[Unhandled Rejection]", reason)
);

// ═══════════════ CHUẨN HÓA DỮ LIỆU PHIÊN TỪ LỊCH SỬ ═══════════════
function extractDiceArray(s) {
  if (!s) return null;
  const raw = s.dices || s.dice || s.xucxac || null;
  if (Array.isArray(raw) && raw.length === 3) {
    const nums = raw.map((x) => Number(x));
    if (nums.every((n) => Number.isFinite(n) && n >= 1 && n <= 6)) {
      return nums;
    }
  }
  if (s.d1 != null && s.d2 != null && s.d3 != null) {
    const nums = [Number(s.d1), Number(s.d2), Number(s.d3)];
    if (nums.every((n) => Number.isFinite(n) && n >= 1 && n <= 6)) {
      return nums;
    }
  }
  return null;
}

function normalizeResult(s, diceArr) {
  const raw = String(
    s.resultTruyenThong || s.result || s.ketQua || s.kq || ""
  ).toUpperCase();
  if (raw === "TAI" || raw === "TÀI" || raw === "T") return "TAI";
  if (raw === "XIU" || raw === "XỈU" || raw === "X") return "XIU";

  if (Array.isArray(diceArr) && diceArr.length === 3) {
    const sum = diceArr.reduce((a, b) => a + b, 0);
    return sum >= 11 ? "TAI" : "XIU";
  }

  const pts = Number(s.point || s.tong || 0);
  if (pts > 0) return pts >= 11 ? "TAI" : "XIU";

  return "XIU";
}

function normalizeSession(s) {
  const id = Number(s.id ?? s.phien ?? s.sessionId ?? s.round);
  if (!Number.isFinite(id) || id <= 0) return null;
  const diceArr = extractDiceArray(s);
  const resultTruyenThong = normalizeResult(s, diceArr);
  const md5 = s.md5 || s.hash || s.md5Hash || null;
  return {
    ...s,
    id,
    dices: diceArr || s.dices || s.dice || null,
    resultTruyenThong,
    md5,
  };
}

function diceOf(s) {
  if (!s) return "?-?-?";
  const d = extractDiceArray(s);
  if (d) return d.join("-");
  return "?-?-?";
}

function pointOf(s) {
  if (!s) return null;
  const d = extractDiceArray(s);
  if (d) return d.reduce((a, b) => a + b, 0);
  return s.point != null ? Number(s.point) : null;
}

// ═══════════════ BỘ NHỚ LƯU TRỮ PHIÊN DÀI HẠN ═══════════════
let sessionArchive = [];

function loadSessionsCache() {
  try {
    if (fs.existsSync(SESSIONS_CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SESSIONS_CACHE_FILE, "utf8"));
      if (Array.isArray(raw)) {
        sessionArchive = raw.map(normalizeSession).filter(Boolean);
      }
    }
  } catch (e) {
    sessionArchive = [];
  }
}

function saveSessionsCache() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      SESSIONS_CACHE_FILE,
      JSON.stringify(sessionArchive.slice(-MAX_HISTORY))
    );
  } catch (e) {}
}

function mergeSessions(newList) {
  const map = new Map();
  for (const s of sessionArchive) {
    const ns = normalizeSession(s);
    if (ns) map.set(ns.id, ns);
  }
  for (const s of newList) {
    const ns = normalizeSession(s);
    if (ns) map.set(ns.id, ns);
  }
  sessionArchive = Array.from(map.values()).sort((a, b) => a.id - b.id);
  if (sessionArchive.length > MAX_HISTORY) {
    sessionArchive = sessionArchive.slice(-MAX_HISTORY);
  }
  saveSessionsCache();
  return sessionArchive;
}

// ═══════════════ LẤY DỮ LIỆU TỰ ĐỘNG BẰNG FETCH ═══════════════
let lastFetchError = null;

async function fetchSessions() {
  let lastErr;
  for (let i = 0; i < 6; i++) {
    try {
      const resp = await fetch(API_URL, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "application/json",
        },
        signal: AbortSignal ? AbortSignal.timeout(8000) : undefined,
      });
      const data = await resp.json();
      const candidateList = Array.isArray(data?.list)
        ? data.list
        : Array.isArray(data?.data?.list)
          ? data.data.list
          : Array.isArray(data?.sessions)
            ? data.sessions
            : null;

      if (candidateList && candidateList.length > 0) {
        lastFetchError = null;
        const normalized = candidateList.map(normalizeSession).filter(Boolean);
        normalized.sort((a, b) => a.id - b.id);
        return mergeSessions(normalized);
      }
      lastErr = new Error(
        "API trả về không có list phiên: " + JSON.stringify(data).slice(0, 200)
      );
    } catch (e) {
      lastErr = e;
    }
    lastFetchError = lastErr ? lastErr.message : String(lastErr);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw lastErr || new Error("Không lấy được dữ liệu từ API sàn");
}

// ═══════════════ PHÂN TÍCH LỊCH SỬ & THUẬT TOÁN v8.1 ═══════════════
function runsOf(history) {
  if (!Array.isArray(history) || history.length === 0) return [];
  const rs = [];
  let s = history[0].resultTruyenThong;
  let l = 1;
  for (let i = 1; i < history.length; i++) {
    if (history[i].resultTruyenThong === s) l++;
    else {
      rs.push({ side: s, len: l });
      s = history[i].resultTruyenThong;
      l = 1;
    }
  }
  rs.push({ side: s, len: l });
  return rs;
}

function summarizeHistory(history) {
  const n = history.length;
  const last10 = history.slice(-10).map((x) => x.resultTruyenThong);
  const last20 = history.slice(-20).map((x) => x.resultTruyenThong);

  let flips10 = 0;
  for (let i = 1; i < last10.length; i++) {
    if (last10[i] !== last10[i - 1]) flips10++;
  }

  const tai10 = last10.filter((x) => x === "TAI").length;
  const xiu10 = last10.length - tai10;
  const tai20 = last20.filter((x) => x === "TAI").length;
  const xiu20 = last20.length - tai20;

  const rs = runsOf(history);
  const curRun = rs.length > 0 ? rs[rs.length - 1] : { side: "XIU", len: 0 };

  return {
    totalSessions: n,
    streakSide: curRun.side,
    streakLen: curRun.len,
    flips10,
    last10Text: last10.map((r) => (r === "TAI" ? "T" : "X")).join("-"),
    ratio10: `${tai10}T/${xiu10}X`,
    ratio20: `${tai20}T/${xiu20}X`,
    tai10,
    xiu10,
    runs: rs,
  };
}

function analyzeZeussHistory(history) {
  const n = history.length;
  if (n < 15) {
    return {
      pick: "TAI",
      confidence: 50,
      theCau: `Đang nạp lịch sử (${n}/15 phiên)`,
      khuyenNghi: "QUAN SÁT - CHỜ NHỊP",
      shouldBet: false,
      reason: "Cần tối thiểu 15 phiên lịch sử để phân tích cầu & hồi quy",
      historySummary: summarizeHistory(history),
    };
  }

  const summary = summarizeHistory(history);
  const cur = history[n - 1];
  const curRes = cur.resultTruyenThong;
  const oppRes = opp(curRes);
  const rawDices = extractDiceArray(cur) || [2, 4, 5];
  const dices = rawDices.slice().sort((a, b) => a - b);
  const isTriple = dices[0] === dices[1] && dices[1] === dices[2];
  const K = summary.streakLen;
  const flips10 = summary.flips10;

  // Lớp 0: Bão 3 mặt đồng chất -> đứng ngoài quan sát
  if (isTriple) {
    return {
      pick: curRes,
      confidence: 50,
      theCau: `Bão đồng chất ${dices.join("-")} (nhịp sốc)`,
      khuyenNghi: "QUAN SÁT - CHỜ NHỊP",
      shouldBet: false,
      reason: "Vừa xuất hiện bão 3 mặt giống nhau -> nghỉ 1 phiên chờ ổn định lịch sử",
      historySummary: summary,
    };
  }

  // Lớp 1: Cầu băm (>=6/10 phiên đảo chiều) -> theo nhịp phiên vừa xổ
  if (flips10 >= 6) {
    const conf = Math.min(72, 63 + (flips10 - 6) * 2);
    return {
      pick: curRes,
      confidence: conf,
      theCau: `Cầu băm ${flips10}/10 đảo (${summary.last10Text}) -> theo nhịp`,
      khuyenNghi: "ĐẸP - NÊN VÀO",
      shouldBet: true,
      reason: `Lịch sử 10 phiên có ${flips10}/10 lần đảo chiều -> ưu tiên theo nhịp phiên vừa xổ`,
      historySummary: summary,
    };
  }

  // Lớp 1.5: Tự học khuôn cầu từ kho lịch sử khi đủ mẫu dày (>=15 mẫu)
  if (n >= 60) {
    const sigMap = {};
    for (let i = 30; i < n; i++) {
      const hh = history.slice(0, i);
      const key = runsOf(hh)
        .slice(-3)
        .map((r) => r.len)
        .join(",");
      sigMap[key] = sigMap[key] || { tiep: 0, nguoc: 0 };
      if (hh[i].resultTruyenThong === hh[i - 1].resultTruyenThong) {
        sigMap[key].tiep++;
      } else {
        sigMap[key].nguoc++;
      }
    }
    const curSig = summary.runs
      .slice(-3)
      .map((r) => r.len)
      .join(",");
    const s = sigMap[curSig];
    if (s && s.tiep + s.nguoc >= 15) {
      const pTiep = s.tiep / (s.tiep + s.nguoc);
      if (pTiep >= 0.65) {
        return {
          pick: curRes,
          confidence: Math.round(50 + 25 * pTiep),
          theCau: `Khuôn lịch sử [${curSig}] -> tiếp (${s.tiep}/${s.tiep + s.nguoc})`,
          khuyenNghi: "ĐẸP - NÊN VÀO",
          shouldBet: true,
          reason: `Khuôn [${curSig}] trong lịch sử tiếp diễn ${s.tiep}/${s.tiep + s.nguoc} lần -> THEO`,
          historySummary: summary,
        };
      }
      if (pTiep <= 0.35) {
        return {
          pick: oppRes,
          confidence: Math.round(50 + 25 * (1 - pTiep)),
          theCau: `Khuôn lịch sử [${curSig}] -> bẻ (${s.nguoc}/${s.tiep + s.nguoc})`,
          khuyenNghi: "ĐẸP - NÊN VÀO",
          shouldBet: true,
          reason: `Khuôn [${curSig}] trong lịch sử gãy ${s.nguoc}/${s.tiep + s.nguoc} lần -> BẺ`,
          historySummary: summary,
        };
      }
    }
  }

  // Lớp 2: Bệt streak >= 4 -> bẻ đón nhịp gãy
  if (K >= 4) {
    return {
      pick: oppRes,
      confidence: Math.min(70, 62 + (K - 4) * 2),
      theCau: `Bẻ bệt ${toLabel(curRes)} nhịp ${K + 1} (${summary.ratio10})`,
      khuyenNghi: "ĐẸP - NÊN VÀO",
      shouldBet: true,
      reason: `Chuỗi bệt ${toLabel(curRes)} đang dài ${K} phiên trong lịch sử -> ưu tiên BẺ`,
      historySummary: summary,
    };
  }

  // Lớp 3: Hồi quy trung bình (Mean Reversion) theo lịch sử 10 phiên
  const countTai = summary.tai10;
  const skew = Math.abs(countTai - 5);
  const mrPick = countTai >= 5 ? "XIU" : "TAI";
  const mrSide = countTai >= 5 ? "xỉu" : "tài";
  return {
    pick: mrPick,
    confidence: Math.min(68, 61 + skew),
    theCau: `Hồi quy lịch sử ${summary.ratio10} -> nghiêng ${mrSide}`,
    khuyenNghi: "ĐẸP - NÊN VÀO",
    shouldBet: true,
    reason: `Lịch sử 10 phiên (${summary.ratio10}, 20 phiên ${summary.ratio20}) -> hồi quy về cân bằng`,
    historySummary: summary,
  };
}

// ═══════════════ QUẢN LÝ VỐN KỶ LUẬT (MAX 2 TAY & COOLDOWN) ═══════════════
const CAPITAL_CONFIG = {
  BASE_BET: 1,
  RECOVERY_BET: 2,
  COOLDOWN_ROUNDS: 2,
};

let capitalState = {
  currentStep: 1,
  inCooldown: 0,
  consecutiveLosses: 0,
  lastSettledPhien: 0,
  netUnits: 0,
};

// ═══════════════ LỊCH SỬ DỰ ĐOÁN & THỐNG KÊ ═══════════════
let predictHistory = [];

function loadHistory() {
  try {
    const forceReset = process.argv.includes("--reset");
    if (fs.existsSync(HISTORY_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
        const sameVersion =
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed[0]._algoVersion === ALGO_VERSION;
        if (forceReset || !sameVersion) {
          console.log(
            `[ZeusS] Làm mới lịch sử dự đoán cho thuật toán ${ALGO_VERSION}`
          );
          try {
            fs.unlinkSync(HISTORY_FILE);
          } catch (e) {}
          predictHistory = [];
          capitalState = {
            currentStep: 1,
            inCooldown: 0,
            consecutiveLosses: 0,
            lastSettledPhien: 0,
            netUnits: 0,
          };
          return;
        }
        predictHistory = parsed;
      } catch (e) {
        predictHistory = [];
      }
    }
  } catch (e) {
    predictHistory = [];
  }
}

function saveHistory() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const toSave = predictHistory.slice(-MAX_HISTORY).map((h) => ({
      ...h,
      _algoVersion: ALGO_VERSION,
    }));
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(toSave, null, 2));
  } catch (e) {}
}

function settleHistory(list) {
  const map = new Map(list.map((s) => [s.id, s.resultTruyenThong]));
  let changed = false;

  for (const h of predictHistory) {
    if (h.Ket_qua === null && map.has(h.Phien)) {
      h.Ket_qua = map.get(h.Phien);
      h.Dung = h.Ket_qua === h.Du_doan;
      changed = true;

      if (h.Phien > capitalState.lastSettledPhien) {
        capitalState.lastSettledPhien = h.Phien;
        const stake = h.Muc_cuoc || 0;

        if (capitalState.inCooldown > 0) {
          capitalState.inCooldown--;
          h.Trang_thai_von = `COOLDOWN (còn ${capitalState.inCooldown} phiên)`;
        } else if (h.Khuyen_nghi && h.Khuyen_nghi.includes("NÊN VÀO")) {
          if (h.Dung) {
            capitalState.netUnits += stake || CAPITAL_CONFIG.BASE_BET;
            h.Trang_thai_von = `TAY ${capitalState.currentStep} -> THẮNG ✅ (+${stake || CAPITAL_CONFIG.BASE_BET}u)`;
            capitalState.currentStep = 1;
            capitalState.consecutiveLosses = 0;
          } else {
            capitalState.netUnits -= stake || CAPITAL_CONFIG.BASE_BET;
            capitalState.consecutiveLosses++;
            if (capitalState.currentStep === 1) {
              h.Trang_thai_von = `TAY 1 -> THUA ❌ (-${stake || CAPITAL_CONFIG.BASE_BET}u, chuyển Tay 2)`;
              capitalState.currentStep = 2;
            } else {
              h.Trang_thai_von = `TAY 2 -> THUA ❌ (-${stake || CAPITAL_CONFIG.RECOVERY_BET}u, CẮT LỖ -> COOLDOWN)`;
              capitalState.currentStep = 1;
              capitalState.inCooldown = CAPITAL_CONFIG.COOLDOWN_ROUNDS;
              capitalState.consecutiveLosses = 0;
            }
          }
        } else {
          h.Trang_thai_von = "QUAN SÁT (Không đặt cược)";
        }
      }
    }
  }

  if (changed) {
    if (predictHistory.length > MAX_HISTORY) {
      predictHistory = predictHistory.slice(-MAX_HISTORY);
    }
    saveHistory();
  }
}

function bootstrapHistoryIfEmpty(sessions) {
  if (predictHistory.length > 5 || !sessions || sessions.length < 20) return;

  console.log(
    `[ZeusS] Đang kiểm định ${sessions.length} phiên lịch sử với ${ALGO_VERSION}...`
  );
  predictHistory = [];
  capitalState = {
    currentStep: 1,
    inCooldown: 0,
    consecutiveLosses: 0,
    lastSettledPhien: 0,
    netUnits: 0,
  };

  for (let i = 15; i < sessions.length; i++) {
    const hist = sessions.slice(0, i);
    const targetSession = sessions[i];
    const actual = targetSession.resultTruyenThong;
    const decision = analyzeZeussHistory(hist);

    let khuyenNghi = decision.khuyenNghi;
    let nenDanh = decision.shouldBet;

    if (capitalState.inCooldown > 0) {
      capitalState.inCooldown--;
      khuyenNghi = `COOLDOWN (${capitalState.inCooldown} phiên)`;
      nenDanh = false;
    }

    const tayVon = nenDanh ? capitalState.currentStep : 0;
    const mucCuoc = !nenDanh
      ? 0
      : capitalState.currentStep === 1
        ? CAPITAL_CONFIG.BASE_BET
        : CAPITAL_CONFIG.RECOVERY_BET;

    const entry = {
      Phien: targetSession.id,
      Du_doan: decision.pick,
      Ket_qua: actual,
      Dung: decision.pick === actual,
      Do_tin_cay: decision.confidence,
      The_cau: decision.theCau,
      Khuyen_nghi: khuyenNghi,
      Ly_do: decision.reason,
      Nen_danh: nenDanh,
      Tay_von: tayVon,
      Muc_cuoc: mucCuoc,
      Trang_thai_von: "",
      _algoVersion: ALGO_VERSION,
    };

    if (nenDanh) {
      if (entry.Dung) {
        capitalState.netUnits += mucCuoc;
        entry.Trang_thai_von = `TAY ${tayVon} -> THẮNG ✅ (+${mucCuoc}u)`;
        capitalState.currentStep = 1;
        capitalState.consecutiveLosses = 0;
      } else {
        capitalState.netUnits -= mucCuoc;
        capitalState.consecutiveLosses++;
        if (capitalState.currentStep === 1) {
          entry.Trang_thai_von = `TAY 1 -> THUA ❌ (-${mucCuoc}u, chuyển Tay 2)`;
          capitalState.currentStep = 2;
        } else {
          entry.Trang_thai_von = `TAY 2 -> THUA ❌ (-${mucCuoc}u, CẮT LỖ -> COOLDOWN)`;
          capitalState.currentStep = 1;
          capitalState.inCooldown = CAPITAL_CONFIG.COOLDOWN_ROUNDS;
          capitalState.consecutiveLosses = 0;
        }
      }
    } else {
      entry.Trang_thai_von =
        capitalState.inCooldown > 0
          ? `COOLDOWN (${capitalState.inCooldown} phiên)`
          : "QUAN SÁT (Không đặt cược)";
    }

    predictHistory.push(entry);
  }
  saveHistory();
  console.log(
    `[ZeusS] Kiểm định xong ${predictHistory.length} phiên. Winrate: ${getStats().Ti_le_thang_thuc_te} | Lãi/lỗ: ${capitalState.netUnits >= 0 ? "+" : ""}${capitalState.netUnits}u`
  );
}

function getStats() {
  const settled = predictHistory.filter((h) => h.Dung !== null);
  const betSettled = settled.filter(
    (h) =>
      h.Nen_danh === true ||
      (h.Khuyen_nghi && h.Khuyen_nghi.includes("NÊN VÀO"))
  );
  let wBet = 0,
    lBet = 0,
    maxWBet = 0,
    maxLBet = 0;
  let totalBetWins = 0;

  for (const h of betSettled) {
    if (h.Dung) {
      wBet++;
      lBet = 0;
      totalBetWins++;
    } else {
      lBet++;
      wBet = 0;
    }
    if (wBet > maxWBet) maxWBet = wBet;
    if (lBet > maxLBet) maxLBet = lBet;
  }

  const winrateBet =
    betSettled.length > 0 ? (totalBetWins / betSettled.length) * 100 : 0;

  return {
    Tong_phien_da_xet: settled.length,
    So_tay_vao_lenh: betSettled.length,
    So_tay_thang: totalBetWins,
    So_tay_thua: betSettled.length - totalBetWins,
    Ti_le_thang_thuc_te: `${winrateBet.toFixed(1)}%`,
    Chuoi_thang_cao_nhat: maxWBet,
    Chuoi_thua_toi_da_khau_von: 2,
    Chuoi_thua_thuc_te: maxLBet,
    Lai_lo_don_vi: `${capitalState.netUnits >= 0 ? "+" : ""}${capitalState.netUnits}u`,
    Ky_luat_von: {
      Tay_hien_tai:
        capitalState.inCooldown > 0
          ? "COOLDOWN (Khóa cược)"
          : `Tay ${capitalState.currentStep}`,
      Dang_cooldown: capitalState.inCooldown > 0,
      Phien_cooldown_con_lai: capitalState.inCooldown,
    },
  };
}

function getHistoryList() {
  return predictHistory
    .filter((h) => h.Dung !== null)
    .slice(-VIEW_LIMIT)
    .reverse()
    .map((h) => {
      const isBet =
        h.Nen_danh === true ||
        (h.Khuyen_nghi && h.Khuyen_nghi.includes("NÊN VÀO"));
      const icon = h.Dung ? "✅" : "❌";
      const tag = isBet ? `[ĐÁNH TAY ${h.Tay_von || 1}]` : "[QUAN SÁT]";
      return `${tag} Phiên: ${h.Phien} - dự đoán: ${toLabel(h.Du_doan)} ${icon} (${h.Do_tin_cay}% - ${h.The_cau})`;
    });
}

// ═══════════════ HÀM RESET TOÀN DIỆN DỮ LIỆU ═══════════════
let latestState = null;
let isPredicting = false;

async function resetAllData() {
  console.log("[ZeusS] Reset toàn bộ lịch sử dự đoán và trạng thái vốn...");
  predictHistory = [];
  capitalState = {
    currentStep: 1,
    inCooldown: 0,
    consecutiveLosses: 0,
    lastSettledPhien: 0,
    netUnits: 0,
  };
  latestState = null;

  try {
    if (fs.existsSync(HISTORY_FILE)) fs.unlinkSync(HISTORY_FILE);
  } catch (e) {}

  const sessions = await fetchSessions();
  bootstrapHistoryIfEmpty(sessions);
  await runAutoPredict();
  return getStats();
}

// ═══════════════ TIẾN TRÌNH DỰ ĐOÁN TỰ ĐỘNG ═══════════════
async function runAutoPredict() {
  if (isPredicting) return;
  isPredicting = true;
  try {
    const sessions = await fetchSessions();
    bootstrapHistoryIfEmpty(sessions);
    settleHistory(sessions);

    const curSession = sessions[sessions.length - 1];
    const nextSessionId = curSession.id + 1;

    let entry = predictHistory.find((h) => h.Phien === nextSessionId);
    if (!entry) {
      const decision = analyzeZeussHistory(sessions);

      let khuyenNghi = decision.khuyenNghi;
      let nenDanh = decision.shouldBet;

      if (capitalState.inCooldown > 0) {
        khuyenNghi = `COOLDOWN (${capitalState.inCooldown} phiên)`;
        nenDanh = false;
      }

      const tayVon = nenDanh ? capitalState.currentStep : 0;
      const mucCuoc = !nenDanh
        ? 0
        : capitalState.currentStep === 1
          ? CAPITAL_CONFIG.BASE_BET
          : CAPITAL_CONFIG.RECOVERY_BET;

      entry = {
        Phien: nextSessionId,
        Du_doan: decision.pick,
        Ket_qua: null,
        Dung: null,
        Do_tin_cay: decision.confidence,
        The_cau: decision.theCau,
        Khuyen_nghi: khuyenNghi,
        Ly_do: decision.reason,
        Nen_danh: nenDanh,
        Tay_von: tayVon,
        Muc_cuoc: mucCuoc,
        Cau_lich_su: decision.historySummary,
        _algoVersion: ALGO_VERSION,
      };
      predictHistory.push(entry);
      saveHistory();

      console.log(`\n======================================================`);
      console.log(
        `[ZeusS | PHIÊN #${nextSessionId}] -> ${toLabel(decision.pick).toUpperCase()} (${decision.confidence}%)`
      );
      console.log(
        `[KHUYẾN NGHỊ] ${khuyenNghi} | [VỐN] Tay ${capitalState.currentStep}`
      );
      console.log(`[THẾ CẦU] ${decision.theCau}`);
      console.log(`[LÝ GIẢI] ${decision.reason}`);
      console.log(`======================================================\n`);
    }

    latestState = {
      cur: curSession,
      entry,
      summary: summarizeHistory(sessions),
    };
  } catch (err) {
    console.error("[AutoPredict Error]", err.message);
    lastFetchError = err.message;
  } finally {
    isPredicting = false;
  }
}

// ═══════════════ ĐỊNH DẠNG ĐẦU RA ═══════════════
function buildResponseData() {
  if (!latestState) {
    return {
      Brand: ZEUSS_META,
      Phien: 0,
      ket_qua: "đang tải...",
      Xuc_xac: "?-?-?",
      Phien_hien_tai: 0,
      Du_doan: "đang phân tích...",
      Do_tin_cay: "0%",
      The_cau: "Đang nạp lịch sử...",
      Khuyen_nghi: "QUAN SÁT - CHỜ NHỊP",
      Thong_ke: {
        Ti_le_thang_thuc_te: "0%",
        Chuoi_thang_cao_nhat: 0,
        Chuoi_thua_cao_nhat: 0,
        So_tay_vao_lenh: 0,
        Lai_lo_don_vi: "0u",
      },
      Ky_luat_von: { Tay_hien_tai: "Tay 1", Dang_cooldown: false },
      Lich_su: [],
      Loi_ket_noi: lastFetchError
        ? `KHÔNG LẤY ĐƯỢC DỮ LIỆU SÀN: ${lastFetchError}`
        : null,
    };
  }

  const { cur, entry, summary } = latestState;
  const stats = getStats();

  return {
    Brand: ZEUSS_META,
    Phien: cur.id,
    ket_qua: toLabel(cur.resultTruyenThong),
    Xuc_xac: diceOf(cur),
    Diem: pointOf(cur),
    Phien_hien_tai: entry.Phien,
    Du_doan: toLabel(entry.Du_doan),
    Do_tin_cay: `${entry.Do_tin_cay}%`,
    The_cau: entry.The_cau || "Đang phân tích",
    Khuyen_nghi: entry.Khuyen_nghi || "QUAN SÁT",
    Nen_danh: entry.Nen_danh,
    Tay_von: entry.Tay_von || 1,
    Ly_do: entry.Ly_do || "",
    Phan_tich_lich_su: summary
      ? {
          Tong_phien_luu: summary.totalSessions,
          Chuoi_hien_tai: `${toLabel(summary.streakSide)} x${summary.streakLen}`,
          Dao_chieu_10_phien: `${summary.flips10}/10`,
          Ty_le_10_phien: summary.ratio10,
          Ty_le_20_phien: summary.ratio20,
          Chuoi_10_phien: summary.last10Text,
        }
      : null,
    Thong_ke: {
      Ti_le_thang_thuc_te: stats.Ti_le_thang_thuc_te,
      Chuoi_thang_cao_nhat: stats.Chuoi_thang_cao_nhat,
      Chuoi_thua_cao_nhat: stats.Chuoi_thua_toi_da_khau_von,
      Chuoi_thua_thuc_te: stats.Chuoi_thua_thuc_te,
      So_tay_vao_lenh: stats.So_tay_vao_lenh,
      So_tay_thang: stats.So_tay_thang,
      So_tay_thua: stats.So_tay_thua,
      Tong_phien: stats.Tong_phien_da_xet,
      Lai_lo_don_vi: stats.Lai_lo_don_vi,
    },
    Ky_luat_von: stats.Ky_luat_von,
    Lich_su: getHistoryList(),
    Loi_ket_noi: lastFetchError,
  };
}

function formatTextOutput(data) {
  const lines = [
    `Brand: ${ZEUSS_META.brand} (${ZEUSS_META.admin})`,
    "",
    `Phien: ${data.Phien}`,
    "",
    `ket_qua: ${data.ket_qua}`,
    "",
    `Xuc_xac: ${data.Xuc_xac} (${data.Diem}d)`,
    "",
    `Phien_hien_tai: ${data.Phien_hien_tai}`,
    "",
    `Du_doan: ${data.Du_doan}`,
    "",
    `Do_tin_cay: ${data.Do_tin_cay}`,
    "",
    `The_cau: ${data.The_cau}`,
    "",
    `Khuyen_nghi: ${data.Khuyen_nghi}`,
    "",
    `Von_khuyen_nghi: ${data.Ky_luat_von ? data.Ky_luat_von.Tay_hien_tai : "Tay 1"} (Max 2 tay cắt lỗ)`,
    "",
    "Thong_ke_thuc_te:",
    `  Ti_le_thang_lenh_danh: ${data.Thong_ke.Ti_le_thang_thuc_te}`,
    `  Chuoi_thang_cao_nhat: ${data.Thong_ke.Chuoi_thang_cao_nhat} tay`,
    `  Chuoi_thua_khau_von_toi_da: 2 tay (Cắt lỗ triệt để)`,
    `  So_tay_vao_lenh: ${data.Thong_ke.So_tay_vao_lenh}`,
    `  Lai_lo_don_vi: ${data.Thong_ke.Lai_lo_don_vi || "0u"}`,
    "",
    "Lich_su:",
    ...(data.Lich_su && data.Lich_su.length > 0
      ? data.Lich_su.map((s) => `  - ${s}`)
      : ["  - Chưa có"]),
  ];
  return lines.join("\n");
}

// ═══════════════ WEB DASHBOARD HTML ═══════════════
app.get("/", (req, res) => {
  const data = buildResponseData();
  const isVao = (data.Khuyen_nghi || "").includes("NÊN VÀO");
  const isCooldown = (data.Khuyen_nghi || "").includes("COOLDOWN");

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ZeusS MD5 LC79 - ${ALGO_VERSION}</title>
  <style>
    :root {
      --bg: #090d16;
      --card-bg: #131b2e;
      --card-border: #1f2a44;
      --text-main: #f8fafc;
      --text-sub: #94a3b8;
      --tai-color: #ef4444;
      --xiu-color: #3b82f6;
      --accent: #10b981;
      --warn: #f59e0b;
      --gold: #fbbf24;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { background: var(--bg); color: var(--text-main); min-height: 100vh; padding: 18px 12px; }
    .container { max-width: 520px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
    .header { text-align: center; padding: 8px 0 4px; position: relative; }
    .header h1 { font-size: 20px; font-weight: 800; letter-spacing: 0.5px; text-transform: uppercase; color: #fff; }
    .badge-sub { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; background: rgba(16, 185, 129, 0.15); color: var(--accent); font-size: 11px; font-weight: 700; margin-top: 6px; border: 1px solid rgba(16, 185, 129, 0.3); }
    .card { background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 16px; padding: 16px; box-shadow: 0 8px 20px rgba(0,0,0,0.4); }
    .card-title { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--text-sub); letter-spacing: 0.8px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }

    .pred-row { display: flex; align-items: center; justify-content: space-between; }
    .pred-val { font-size: 46px; font-weight: 900; text-transform: uppercase; line-height: 1; }
    .val-tai { color: var(--tai-color); text-shadow: 0 0 24px rgba(239, 68, 68, 0.45); }
    .val-xiu { color: var(--xiu-color); text-shadow: 0 0 24px rgba(59, 130, 246, 0.45); }
    .conf-box { text-align: right; }
    .conf-num { font-size: 28px; font-weight: 900; color: var(--gold); }
    .conf-sub { font-size: 11px; color: var(--text-sub); }

    .status-tag { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 800; margin-top: 8px; }
    .tag-vao { background: rgba(16, 185, 129, 0.2); color: var(--accent); border: 1px solid rgba(16, 185, 129, 0.4); }
    .tag-cho { background: rgba(245, 158, 11, 0.2); color: var(--warn); border: 1px solid rgba(245, 158, 11, 0.4); }
    .tag-cool { background: rgba(239, 68, 68, 0.2); color: var(--tai-color); border: 1px solid rgba(239, 68, 68, 0.4); }

    .capital-bar { display: flex; align-items: center; justify-content: space-between; background: #0c1220; border-radius: 10px; padding: 10px 14px; margin-top: 10px; border: 1px solid #1a253d; }
    .capital-tag { font-weight: 800; font-size: 13px; color: #38bdf8; }

    .dice-badge { display: inline-block; padding: 4px 10px; background: #0c1220; border-radius: 8px; font-family: monospace; font-size: 16px; font-weight: bold; color: #38bdf8; border: 1px solid #1e293b; }

    .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .stat-box { background: #0c1220; border-radius: 12px; padding: 10px; text-align: center; border: 1px solid #1a253d; }
    .stat-num { font-size: 22px; font-weight: 900; margin-top: 4px; }
    .stat-win { color: var(--accent); }
    .stat-loss { color: #f87171; }
    .stat-rate { color: var(--gold); }
    .stat-lbl { font-size: 10px; color: var(--text-sub); text-transform: uppercase; }

    .btn-reset { background: #dc2626; color: #fff; border: none; padding: 8px 14px; border-radius: 8px; font-size: 12px; font-weight: bold; cursor: pointer; transition: 0.2s; display: inline-flex; align-items: center; gap: 6px; }
    .btn-reset:hover { background: #b91c1c; transform: scale(1.02); }

    .history-list { max-height: 340px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
    .history-item { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; background: #0c1220; border-radius: 8px; font-size: 12px; font-family: monospace; border-left: 3px solid #334155; }
    .history-item.win { border-left-color: var(--accent); }
    .history-item.loss { border-left-color: var(--tai-color); }
    .history-item.skip { border-left-color: #64748b; opacity: 0.65; }
    .links-row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 6px; }
    .links-row a { color: #38bdf8; font-size: 11px; text-decoration: none; }
    .footer { text-align: center; font-size: 11px; color: #64748b; padding: 6px 0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>ZEUSS MD5 LC79 • ${ALGO_VERSION}</h1>
      <span class="badge-sub">Admin ${ZEUSS_META.admin} • Phân tích lịch sử phiên • Mean Reversion & Cầu băm</span>
      <div style="margin-top:10px;">
        <button class="btn-reset" onclick="doReset()">🔄 RESET DỮ LIỆU & DỰ ĐOÁN MỚI</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>PHIÊN KẾ TIẾP: #${data.Phien_hien_tai}</span>
        <span style="font-size:10px; color:#38bdf8;">${ALGO_VERSION}</span>
      </div>
      <div class="pred-row">
        <div>
          <div class="pred-val ${data.Du_doan === "tài" ? "val-tai" : "val-xiu"}">${data.Du_doan}</div>
          <div class="status-tag ${isVao ? "tag-vao" : isCooldown ? "tag-cool" : "tag-cho"}">
            <span>●</span> ${data.Khuyen_nghi}
          </div>
        </div>
        <div class="conf-box">
          <div class="conf-num">${data.Do_tin_cay}</div>
          <div class="conf-sub">Độ tin cậy</div>
          <div style="font-size:11px; color:var(--text-sub); margin-top:6px;">${data.The_cau}</div>
        </div>
      </div>

      <div class="capital-bar">
        <span style="font-size:11px; color:var(--text-sub);">KỶ LUẬT VỐN (${data.Thong_ke.Lai_lo_don_vi || "0u"}):</span>
        <span class="capital-tag">${data.Ky_luat_von ? data.Ky_luat_von.Tay_hien_tai : "Tay 1"} (Cắt lỗ Max 2 tay)</span>
      </div>
      ${data.Phan_tich_lich_su ? `<div style="font-size:11px; color:#93c5fd; margin-top:8px;">📊 Lịch sử: ${data.Phan_tich_lich_su.Tong_phien_luu} phiên | Chuỗi: ${data.Phan_tich_lich_su.Chuoi_hien_tai} | 10P: ${data.Phan_tich_lich_su.Ty_le_10_phien} | 20P: ${data.Phan_tich_lich_su.Ty_le_20_phien}</div>` : ""}
      ${data.Ly_do ? `<div style="font-size:11px; color:#cbd5e1; margin-top:6px; font-style:italic;">💡 ${data.Ly_do}</div>` : ""}
    </div>

    <div class="card">
      <div class="card-title">PHIÊN VỪA XỔ: #${data.Phien}</div>
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span style="font-size:22px; font-weight:bold; text-transform:uppercase; color:${data.ket_qua === "tài" ? "var(--tai-color)" : "var(--xiu-color)"}">${data.ket_qua} (${data.Diem || 0}đ)</span>
        <span class="dice-badge">🎲 ${data.Xuc_xac}</span>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-box">
        <div class="stat-lbl">TỶ LỆ THẮNG LỆNH</div>
        <div class="stat-num stat-rate">${data.Thong_ke.Ti_le_thang_thuc_te}</div>
      </div>
      <div class="stat-box">
        <div class="stat-lbl">CHUỖI THẮNG CAO NHẤT</div>
        <div class="stat-num stat-win">${data.Thong_ke.Chuoi_thang_cao_nhat} tay</div>
      </div>
      <div class="stat-box">
        <div class="stat-lbl">CHUỖI THUA TỐI ĐA</div>
        <div class="stat-num stat-loss">${data.Thong_ke.Chuoi_thua_cao_nhat} tay</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">LỊCH SỬ ĐÁNH & QUAN SÁT GẦN ĐÂY</div>
      <div class="history-list">
        ${data.Lich_su
          .map((item) => {
            const isWin = item.includes("✅");
            const isSkip = item.includes("[QUAN SÁT]");
            const cls = isSkip ? "skip" : isWin ? "win" : "loss";
            const resText = isSkip ? "QUAN SÁT" : isWin ? "THẮNG" : "THUA";
            const resColor = isSkip
              ? "#94a3b8"
              : isWin
                ? "var(--accent)"
                : "var(--tai-color)";
            return `<div class="history-item ${cls}"><span>${item}</span><span style="font-weight:bold; color:${resColor}; margin-left:8px;">${resText}</span></div>`;
          })
          .join("")}
      </div>
    </div>

    <div class="footer">
      <div>${ZEUSS_META.brand} • ${ZEUSS_META.hometown} (${ZEUSS_META.address}) • Admin ${ZEUSS_META.admin}</div>
      <div class="links-row">
        <a href="${ZEUSS_META.channels.shareToolFree}" target="_blank">Share Tool Free</a>
        <a href="${ZEUSS_META.channels.chatChannel}" target="_blank">Kênh Chat</a>
        <a href="${ZEUSS_META.channels.notifyChannel}" target="_blank">Kênh Thông Báo</a>
      </div>
    </div>
  </div>

  <script>
    async function doReset() {
      if (confirm("Bạn có chắc chắn muốn RESET sạch toàn bộ lịch sử và dự đoán cũ để bắt đầu lại từ đầu với thuật toán mới không?")) {
        try {
          const resp = await fetch("/api/reset", { method: "POST" });
          const res = await resp.json();
          alert(res.message || "Đã reset thành công!");
          location.reload();
        } catch (e) {
          alert("Lỗi khi reset: " + e.message);
        }
      }
    }
    setTimeout(() => { location.reload(); }, 5000);
  </script>
</body>
</html>`;
  res.send(html);
});

app.get("/text", (req, res) => {
  const data = buildResponseData();
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.send(formatTextOutput(data));
});

app.get("/api/predict", (req, res) => {
  res.json(buildResponseData());
});

app.get("/api/sessions", (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const recent = sessionArchive.slice(-limit).reverse().map((s) => ({
    id: s.id,
    ket_qua: toLabel(s.resultTruyenThong),
    xuc_xac: diceOf(s),
    diem: pointOf(s),
    md5: s.md5 || null,
  }));
  res.json({
    brand: ZEUSS_META,
    totalCached: sessionArchive.length,
    sessions: recent,
  });
});

app.get("/api/history", (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  res.json({
    brand: ZEUSS_META,
    algoVersion: ALGO_VERSION,
    stats: getStats(),
    history: predictHistory.slice(-limit).reverse(),
  });
});

app.all("/api/reset", async (req, res) => {
  try {
    const stats = await resetAllData();
    res.json({
      success: true,
      message: `Đã reset sạch lịch sử và dự đoán cũ thành công! Đã nạp lại thuật toán ${ALGO_VERSION}.`,
      stats,
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    brand: ZEUSS_META.brand,
    algoVersion: ALGO_VERSION,
    cachedSessions: sessionArchive.length,
    uptime: Math.round(process.uptime()),
    timestamp: Date.now(),
    loi_ket_noi: lastFetchError,
  });
});

// ═══════════════ KHỞI ĐỘNG SERVER ═══════════════
loadSessionsCache();
loadHistory();

app.listen(PORT, HOST, () => {
  console.log(`=================================================`);
  console.log(`[ZeusS MD5 Server] Đang chạy tại http://${HOST}:${PORT}`);
  console.log(`[ZeusS MD5 Server] Phiên bản: ${ALGO_VERSION}`);
  console.log(`[ZeusS MD5 Server] Admin: ${ZEUSS_META.admin}`);
  console.log(`[ZeusS MD5 Server] Cổng reset trực tiếp: /api/reset`);
  console.log(`=================================================`);

  runAutoPredict();

  if (cron && typeof cron.schedule === "function") {
    cron.schedule("*/6 * * * * *", () => {
      runAutoPredict();
    });
  } else {
    setInterval(() => {
      runAutoPredict();
    }, 6000);
  }
});
