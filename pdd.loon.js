// 拼多多打卡（自动获取 CK）— Loon 移植版
// 移植自 ZenmoFeiShi/Qx 的 pdddk.js v1.0.0（2026/12/19），原作者：TG@ZenMoFiShi
//
// 同一个文件由 Loon 调用两次：
//   - http-request（m.pinduoduo.net / api.pinduoduo.com / mobile.yangkeduo.com）：捕获 CK 等登录凭证
//   - cron（每天 08:18）：用已保存的凭证查询打卡状态并打卡
// 仅替换了脚本运行时 API（本地存储 / HTTP 客户端 / 通知）并去掉 async/await、clearTimeout 等，
// 接口地址、请求头、请求体、业务判断和文案均保持原脚本行为。状态键沿用 pdd_qx_state_v1。

(function () {
  "use strict";

  var PDD_NAME = "拼多多打卡";
  var PDD_STATE_KEY = "pdd_qx_state_v1";
  var PDD_API_BASE = "https://m.pinduoduo.net/proxy/api/api";
  var PDD_DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Model/iPhone15,3 phh_ios_version/8.35.0 phh_ios_build/202612071710 pversion/0";
  var PDD_PAGE_URL = "https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&_pdd_fs=1&_pdd_tc=ffffff&_pdd_sbs=1&access_from=home&anchor_module=point_sign_module";

  function pddHeader(headers, name) {
    var keys = Object.keys(headers || {});
    var target = String(name).toLowerCase();
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === target) return String(headers[keys[i]] || "");
    }
    return "";
  }

  function pddLoad() {
    try {
      var raw = $persistentStore.read(PDD_STATE_KEY);
      var obj = JSON.parse(raw || "{}");
      return obj && typeof obj === "object" ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function pddSave(state) {
    var ok = $persistentStore.write(JSON.stringify(state), PDD_STATE_KEY);
    if (!ok) pddLog("状态保存失败");
    return ok;
  }

  function pddNotify(title, body) {
    $notification.post(PDD_NAME, title, body || "");
  }

  function pddLog(text) {
    console.log("[拼多多打卡] " + text);
  }

  function pddError(err) {
    return (err && (err.message || err.error)) || String(err || "未知错误");
  }

  function pddSleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function pddParseCookie(str) {
    var map = {};
    String(str || "").split(";").forEach(function (part) {
      var idx = part.indexOf("=");
      if (idx <= 0) return;
      var key = part.slice(0, idx).trim();
      var val = part.slice(idx + 1).trim();
      if (key) map[key] = val;
    });
    return map;
  }

  function pddCookieLine(map) {
    return Object.keys(map || {}).filter(function (k) {
      return map[k] !== undefined && map[k] !== "";
    }).map(function (k) {
      return k + "=" + map[k];
    }).join("; ");
  }

  function pddMergeCookies(dst, src) {
    var changed = false;
    Object.keys(src || {}).forEach(function (key) {
      var val = String(src[key] === undefined ? "" : src[key]);
      if (!val) return;
      if (String(dst[key] === undefined ? "" : dst[key]) !== val) {
        dst[key] = val;
        changed = true;
      }
    });
    return changed;
  }

  function pddNum(val, fallback) {
    var n = Number(val);
    return isFinite(n) ? n : fallback;
  }

  // ---------- 1) 捕获 CK / Cookie / anti-token / UA / 页面地址 ----------
  function pddCaptureRequest(req) {
    var url = String((req && req.url) || "");
    var headers = (req && req.headers) || {};
    var st = pddLoad();
    var isApiHost = /^https?:\/\/api\.pinduoduo\.com\//i.test(url);
    var bucketName = isApiHost ? "apiCookies" : "cookies";
    if (!st[bucketName] || typeof st[bucketName] !== "object") st[bucketName] = {};

    var dirty = false;
    var oldToken = st.token || "";

    var cookieMap = pddParseCookie(pddHeader(headers, "cookie"));
    if (Object.keys(cookieMap).length && pddMergeCookies(st[bucketName], cookieMap)) dirty = true;

    var hdrToken = pddHeader(headers, "accesstoken").trim();
    var web = st.cookies || {};

    if (hdrToken) {
      if (hdrToken !== oldToken) {
        st.token = hdrToken;
        st.cookies = st.cookies || {};
        st.cookies.PDDAccessToken = hdrToken;
        dirty = true;
      }
    } else if (!oldToken && web.PDDAccessToken) {
      st.token = web.PDDAccessToken;
      dirty = true;
    }

    var uidMatch = url.match(/[?&]pdduid=(\d+)/);
    var uidCandidate = (uidMatch && uidMatch[1] !== "0" ? uidMatch[1] : "") || (web.pdd_user_id && web.pdd_user_id !== "0" ? web.pdd_user_id : "");
    if (uidCandidate && uidCandidate !== "0" && uidCandidate !== st.uid) {
      st.uid = uidCandidate;
      dirty = true;
    }
    if (web.pdd_user_uin && web.pdd_user_uin !== st.uin) {
      st.uin = web.pdd_user_uin;
      dirty = true;
    }

    var anti = pddHeader(headers, "anti-token").trim();
    if (anti && anti.length >= 20 && anti !== st.antiToken) {
      st.antiToken = anti;
      dirty = true;
    }

    var ua = pddHeader(headers, "user-agent").trim();
    if (ua && !isApiHost && /iPhone|iPad|Android/i.test(ua) && ua !== st.ua) {
      st.ua = ua;
      dirty = true;
    }

    var referer = pddHeader(headers, "referer").trim();
    if (referer && /xbrand_points_landing|tandy_vase/i.test(referer) && referer !== st.pageUrl) {
      st.pageUrl = referer;
      dirty = true;
    }

    var tokenChanged = !!(st.token && st.token !== oldToken);
    if (dirty) {
      st.updatedAt = Date.now();
      pddSave(st);
      if (tokenChanged) {
        pddLog("CK 已" + (oldToken ? "更新" : "获取") + "，Cookie 项数=" + Object.keys(st.cookies || {}).length + "，anti-token=" + (st.antiToken ? "有" : "无"));
        if (!oldToken) {
          pddNotify("CK 获取成功", "登录凭证已自动保存，每日自动打卡");
        } else {
          pddNotify("CK 已更新", "已捕获新的登录凭证");
        }
      }
    }
  }

  function pddBuildCookie(st) {
    var map = Object.assign({}, st.cookies || {});
    if (st.token) map.PDDAccessToken = st.token;
    if (st.uid) map.pdd_user_id = st.uid;
    if (st.uin) map.pdd_user_uin = st.uin;
    return pddCookieLine(map);
  }

  // ---------- 2) 统一的 POST 请求（Loon 的 $httpClient.post 是回调式） ----------
  function pddPost(st, path, payload) {
    var url = PDD_API_BASE + path + (path.indexOf("?") >= 0 ? "&" : "?") + "pdduid=" + encodeURIComponent(st.uid || "0");
    var headers = {
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      "Content-Type": "application/json;charset=UTF-8",
      "Origin": "https://m.pinduoduo.net",
      "Referer": st.pageUrl || PDD_PAGE_URL,
      "User-Agent": st.ua || PDD_DEFAULT_UA,
      "Cookie": pddBuildCookie(st),
      "p-mode": "1"
    };
    if (st.antiToken) headers["anti-token"] = st.antiToken;

    var opts = {
      url: url,
      headers: headers,
      body: JSON.stringify(payload || {}),
      timeout: 20000,
      // 使用脚本自己拼出来的 Cookie，关闭 Loon 的自动 Cookie 罐，避免混入其它 Cookie
      "auto-cookie": false
    };

    return new Promise(function (resolve, reject) {
      var settled = false;
      $httpClient.post(opts, function (error, response, data) {
        if (settled) return;
        settled = true;

        if (error) {
          reject(new Error(pddError(error)));
          return;
        }

        var body = data == null ? "" : String(data);
        var json = null;
        try { json = JSON.parse(body); } catch (e) { json = null; }
        resolve({ status: response ? response.status : undefined, json: json, body: body });
      });
    });
  }

  function pddRespCode(json) {
    if (!json || typeof json !== "object") return null;
    if (json.error_code !== undefined && json.error_code !== null) return pddNum(json.error_code, null);
    if (json.errorCode !== undefined && json.errorCode !== null) return pddNum(json.errorCode, null);
    return null;
  }

  function pddRespMsg(json) {
    if (!json || typeof json !== "object") return "";
    return String(json.error_msg || json.errorMsg || json.message || json.toast || "");
  }

  function pddIsAuthFail(json) {
    var code = pddRespCode(json);
    return code === 40001 || code === 40003 || code === 43058;
  }

  function pddIsRisk(json) {
    var code = pddRespCode(json);
    var msg = pddRespMsg(json);
    return code === 54001 || code === 54002 || code === 54003 || code === 43042 || code === 10018 || /风控|验证|拦截|频繁|异常|anti/i.test(msg);
  }

  function pddAnalyzeIndex(json) {
    var root = (json && (json.result || json.data)) || {};
    var signIn = root.signIn || root.sign_in || {};
    var rawList = signIn.sevenSignItemList || signIn.seven_sign_item_list || [];
    var list = Array.isArray(rawList) ? rawList : [];
    var btn = signIn.signBtnStatus !== undefined ? pddNum(signIn.signBtnStatus, -1) : pddNum(signIn.sign_btn_status, -1);
    var today = null;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it && (it.todayItem === true || it.today_item === true)) { today = it; break; }
    }
    if (!today) {
      for (var j = 0; j < list.length; j++) {
        var item = list[j];
        if (item && (pddNum(item.status, -1) === 0 || pddNum(item.status, -1) === 3)) { today = item; break; }
      }
    }
    var status = today ? pddNum(today.status, -1) : -1;
    var isDraw = !!(today && (today.isDraw === true || today.is_draw === true));
    var state = "unknown";
    if (isDraw) state = "draw";
    else if (today && status === 0) state = "can";
    else if (today && (status === 1 || status === 3)) state = "signed";
    else if (!today && btn === 0) state = "can";
    else if (!today && btn > 0) state = "signed";
    else if (status === 4) state = "notSign";
    var daysRaw = signIn.signInStatus !== undefined ? signIn.signInStatus : signIn.sign_in_status;
    var days = daysRaw !== undefined && daysRaw !== null && daysRaw !== "" && isFinite(Number(daysRaw)) ? Number(daysRaw) : null;
    var pointRaw = root.point !== undefined ? root.point : root.userPoint;
    var point = pointRaw !== undefined && pointRaw !== null && pointRaw !== "" && isFinite(Number(pointRaw)) ? Number(pointRaw) : null;
    return {
      state: state,
      status: status,
      btn: btn,
      isDraw: isDraw,
      days: days,
      point: point,
      hasSignModule: !!(root.signIn || root.sign_in)
    };
  }

  function pddSummary(info) {
    var parts = [];
    if (info && info.point !== null && info.point !== undefined) parts.push("积分：" + info.point);
    if (info && info.days !== null && info.days !== undefined) parts.push("连续打卡：" + info.days + " 天");
    return parts.join("\n");
  }

  function pddToday() {
    var d = new Date();
    function pad2(n) { return n < 10 ? "0" + n : String(n); }
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  // ---------- 3) 定时任务：查状态 → 需要时打卡 → 等 1 秒复查 → 汇总通知 ----------
  // 原 QX 版用 async/await；这里用 Promise 链实现完全相同的顺序与分支。
  function pddCron() {
    var st = pddLoad();
    if (!st.token && !st.uid) {
      pddNotify("未获取到 CK", "请先打开拼多多 → 百亿补贴会员页（打卡页）一次，自动获取登录凭证");
      return Promise.resolve();
    }
    if (!st.token || !st.uid) {
      pddNotify("CK 不完整", "缺少 " + (!st.token ? "PDDAccessToken" : "pdd_user_id") + "，请打开拼多多百亿补贴会员页一次");
      return Promise.resolve();
    }
    pddLog("开始：uid=" + st.uid + "，token 长度=" + st.token.length);

    var indexPayload = { access_from: "home", isPostRisk: true };
    var signPayload = { is_draw: false, isPostRisk: true };

    return pddPost(st, "/brand-burberry/bybt_point/index", indexPayload).then(function (indexRes) {
      pddLog("index HTTP=" + indexRes.status + " body=" + String(indexRes.body || "").slice(0, 200));

      if (pddIsAuthFail(indexRes.json)) {
        pddNotify("拼多多 CK 已失效", "请打开拼多多 App 或百亿补贴会员打卡页一次，自动捕获新的 CK");
        return;
      }
      if (!indexRes.json || indexRes.json.success === false) {
        var msg = pddRespMsg(indexRes.json) || ("HTTP " + indexRes.status);
        var code = pddRespCode(indexRes.json);
        pddNotify(pddIsRisk(indexRes.json) ? "打卡被风控" : "打卡失败", (code !== null ? "错误码：" + code + "\n" : "") + msg);
        return;
      }

      var before = pddAnalyzeIndex(indexRes.json);
      pddLog("状态=" + before.state + "，btn=" + before.btn + "，今日status=" + before.status + "，积分=" + before.point + "，连续=" + before.days);

      if (before.state === "signed") {
        pddNotify("今日已打卡", pddSummary(before) || "明日可继续打卡");
        st.lastRunDate = pddToday();
        st.lastResult = "signed";
        pddSave(st);
        return;
      }
      if (before.state === "draw") {
        pddNotify("今日为打卡抽奖日", "已跳过，不自动抽奖" + (pddSummary(before) ? "\n" + pddSummary(before) : ""));
        st.lastRunDate = pddToday();
        st.lastResult = "draw";
        pddSave(st);
        return;
      }
      if (before.state !== "can") {
        pddNotify("今日暂不可打卡", (before.hasSignModule ? "未找到可打卡状态" : "页面未返回打卡模块") + (pddSummary(before) ? "\n" + pddSummary(before) : ""));
        st.lastRunDate = pddToday();
        st.lastResult = "unknown";
        pddSave(st);
        return;
      }

      return pddPost(st, "/brand-burberry/bybt_point/manual_sign", signPayload).then(function (signRes) {
        pddLog("manual_sign HTTP=" + signRes.status + " body=" + String(signRes.body || "").slice(0, 200));

        if (pddIsAuthFail(signRes.json)) {
          pddNotify("拼多多 CK 已失效", "请打开拼多多 App 或百亿补贴会员打卡页一次，自动捕获新的 CK");
          return;
        }
        if (!signRes.json || signRes.json.success === false) {
          var signMsg = pddRespMsg(signRes.json) || ("HTTP " + signRes.status);
          var signCode = pddRespCode(signRes.json);
          if (/已打卡|已签到|已签|重复/.test(signMsg)) {
            pddNotify("今日已打卡", (pddSummary(before) ? pddSummary(before) + "\n" : "") + signMsg);
            return;
          }
          pddNotify(pddIsRisk(signRes.json) ? "打卡被风控" : "打卡失败", (signCode !== null ? "错误码：" + signCode + "\n" : "") + signMsg);
          return;
        }

        var signResult = (signRes.json && (signRes.json.result || {})) || {};
        var toast = String(signResult.toast || signRes.json.toast || "").trim();
        var after = before;

        return pddSleep(1000).then(function () {
          // 复查：网络错误或解析/处理异常都只记日志，不影响已成功的打卡通知
          return pddPost(st, "/brand-burberry/bybt_point/index", indexPayload).then(function (again) {
            if (again.json && again.json.success !== false && !pddIsAuthFail(again.json)) after = pddAnalyzeIndex(again.json);
          }).then(null, function (e) {
            pddLog("复查失败：" + pddError(e));
          });
        }).then(function () {
          var lines = [];
          if (toast) lines.push(toast);
          if (after.point !== null && before.point !== null && after.point !== before.point) {
            lines.push("积分：" + before.point + " → " + after.point + "（+" + (after.point - before.point) + "）");
          } else if (after.point !== null) {
            lines.push("积分：" + after.point);
          }
          if (after.days !== null && after.days !== undefined) lines.push("连续打卡：" + after.days + " 天");
          pddNotify("拼多多打卡成功", lines.join("\n") || "打卡完成");

          st.lastRunDate = pddToday();
          st.lastResult = "signed";
          pddSave(st);
        });
      }, function (e) {
        pddNotify("打卡失败", "签到请求失败：" + pddError(e));
      });
    }, function (e) {
      pddNotify("打卡失败", "网络请求失败：" + pddError(e));
    });
  }

  function pddHandleCronError(e) {
    var msg = pddError(e);
    pddLog("cron 异常：" + msg);
    try {
      pddNotify("打卡异常", msg);
    } finally {
      $done();
    }
  }

  // cron / 手动运行没有 $request；http-request 场景才有
  var pddIsRequest = typeof $request !== "undefined" && $request !== null;

  if (pddIsRequest) {
    try {
      pddCaptureRequest($request);
    } catch (e) {
      pddLog("hook 异常：" + pddError(e));
    }
    // 不修改任何请求内容，直接放行
    $done({});
  } else {
    try {
      pddCron().then(function () {
        $done();
      }, pddHandleCronError);
    } catch (e) {
      pddHandleCronError(e);
    }
  }
})();
