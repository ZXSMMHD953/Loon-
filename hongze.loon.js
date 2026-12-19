// 洪泽论坛 每日签到（多账号）— Loon 移植版
// 移植自 ZenmoFeiShi/Qx 的 QX 脚本《洪泽论坛 每日签到（多账号）》，原作者：怎么肥事（2026/07/06）
//
// 与 QX 版的差异只在脚本运行时 API 和配置格式，接口与凭证格式完全沿用原脚本：
//   $prefs.valueForKey / setValueForKey  ->  $persistentStore.read / write
//   $task.fetch                          ->  $httpClient.get
//   $notify                              ->  $notification.post
// 同一个文件由 Loon 插件调用两次：http-request 负责抓取 Cookie，cron 负责定时签到。

(function () {
  "use strict";

  var STORE_KEY = "hongze_accounts";
  var SIGN_URL = "https://app.hongze.net/mag/sign/v1/sign/sign";
  var REQUEST_TIMEOUT_MS = 15000;

  function readAccounts() {
    try {
      var raw = $persistentStore.read(STORE_KEY);
      var obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function saveAccounts(accounts) {
    var ok = $persistentStore.write(JSON.stringify(accounts), STORE_KEY);
    if (!ok) {
      console.log("【洪泽论坛】账号写入本地存储失败");
    }
    return ok;
  }

  // Loon / 各平台下发的 header 名大小写不一定一致，这里做一次大小写不敏感取值
  function getHeader(headers, name) {
    if (!headers) return "";
    if (typeof headers[name] === "string") return headers[name];
    var lower = name.toLowerCase();
    for (var key in headers) {
      if (String(key).toLowerCase() === lower) {
        return headers[key] == null ? "" : String(headers[key]);
      }
    }
    return "";
  }

  function shortUid(uid) {
    return String(uid).slice(0, 6) + "…";
  }

  // ---------- 1) 抓取并保存 Cookie（http-request 触发） ----------
  function handleRequest(req) {
    var headers = req.headers || {};
    var cookie = getHeader(headers, "Cookie");
    var ua = getHeader(headers, "User-Agent");

    // 只保留形如 <32位十六进制>=<32位十六进制> 的持久化登录 Cookie
    var persist = cookie
      .split(";")
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return /^[a-f0-9]{32}=[a-f0-9]{32}$/i.test(s); })
      .join("; ");

    if (!persist) {
      // 不修改、不拦截原请求，继续放行
      $done({});
      return;
    }

    var uid = persist.split("=")[1];
    var accounts = readAccounts();
    var isNew = !accounts[uid];

    accounts[uid] = {
      "User-Agent": ua || "MAGAPPX",
      "Cookie": persist
    };

    if (!saveAccounts(accounts)) {
      $notification.post("洪泽论坛签到", "❌ 保存账号失败", "写入 Loon 本地存储失败，请重试");
      $done({});
      return;
    }

    var total = Object.keys(accounts).length;
    console.log("【洪泽论坛】" + (isNew ? "新增" : "更新") + "账号 " + uid + "，当前共 " + total + " 个");
    $notification.post(
      "洪泽论坛签到",
      (isNew ? "新增" : "更新") + "账号成功",
      "当前共 " + total + " 个账号，凭证已保存"
    );
    $done({});
  }

  // ---------- 2) 单账号签到（$httpClient.get 替代 $task.fetch） ----------
  function signIn(uid, account, callback) {
    var headers = {
      "User-Agent": account["User-Agent"] || "MAGAPPX",
      "Cookie": account["Cookie"],
      "Accept": "*/*",
      "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      "X-Requested-With": "XMLHttpRequest"
    };

    $httpClient.get(
      {
        url: SIGN_URL,
        headers: headers,
        timeout: REQUEST_TIMEOUT_MS,
        // 多账号隔离：关掉自动 Cookie，避免账号之间互相串 Cookie
        "auto-cookie": false,
        "auto-redirect": false
      },
      function (error, response, data) {
        var line;

        if (error) {
          console.log("【洪泽论坛】账号" + uid + " 请求失败：" + error);
          callback("⚠️ " + shortUid(uid) + " 请求失败 " + error);
          return;
        }

        var status = response ? response.status : "";
        var body = data == null ? "" : String(data);
        console.log("【洪泽论坛】账号" + uid + " 响应（HTTP " + status + "）：\n" + body);

        try {
          var json = JSON.parse(body);
          if (json && (json.success === true || json.code === 100 || json.code === 0)) {
            var info = json.data || {};
            var des = info.des || "签到成功";
            var cont = info.continue_des || "";
            line = "✅ " + shortUid(uid) + " " + des + (cont ? " | " + cont : "");
          } else {
            line = "⚠️ " + shortUid(uid) + " " + ((json && json.msg) || "失败");
          }
        } catch (e) {
          line = "⚠️ " + shortUid(uid) + " 解析失败，Cookie可能失效";
        }

        callback(line);
      }
    );
  }

  // ---------- 3) 定时任务：逐账号签到，全部结束后汇总通知 ----------
  function runCheckin() {
    var accounts = readAccounts();
    var uids = Object.keys(accounts);

    if (uids.length === 0) {
      $notification.post("洪泽论坛签到", "⚠️ 未获取到账号", "请先打开App进入「我的」页面触发获取");
      console.log("【洪泽论坛】无账号，无法执行签到");
      $done();
      return;
    }

    var results = [];
    var index = 0;

    function next() {
      if (index >= uids.length) {
        $notification.post("洪泽论坛签到完成", "共 " + uids.length + " 个账号", results.join("\n"));
        console.log("【洪泽论坛】全部完成：\n" + results.join("\n"));
        $done();
        return;
      }

      var uid = uids[index++];
      signIn(uid, accounts[uid], function (line) {
        results.push(line);
        next();
      });
    }

    // 原 QX 版用 for + await 顺序请求；Loon 版用回调递归，效果相同且不依赖 async/await
    next();
  }

  // cron 场景没有 $request，用 typeof 判断，避免 ReferenceError
  if (typeof $request !== "undefined" && $request) {
    handleRequest($request);
  } else {
    runCheckin();
  }
})();
