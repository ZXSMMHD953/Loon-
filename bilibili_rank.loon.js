// bilibili星榜全网热播 — Loon 移植版
// 移植自 ZenmoFeiShi/Qx 的 TaskHotBiliVideo.js（原作者：怎么肥事，2024-07-07）
// 原脚本是定时拉取 B 站「星榜」并通知的 cron 任务，不需要 Cookie/登录，也不需要 MITM。
// Loon 适配：$task.fetch(GET) -> $httpClient.get 回调；$notify -> $notification.post；
//            QX 的 media-url 通知附件 -> Loon 的 { mediaUrl }。

(function () {
  "use strict";

  var RANK_URL = "https://api.bilibili.com/pgc/review/gateway/movie/rank/infos?rank_type=COMBINATION&scene_type=1";
  var RANK_TITLE = "bilibili星榜";
  var RANK_SUBTITLE = "按过去两周热门稿件数量排序，每日18点更新";
  var RANK_HEADERS = {
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Site": "same-site",
    "Origin": "https://m.bilibili.com",
    "Sec-Fetch-Mode": "cors",
    "Referer": "https://m.bilibili.com/bangumi/v2/rank-list?navhide=1&from_spmid=creation.hot-tab.0.0&native.theme=1&night=0",
    "Accept-Language": "zh-CN,zh-Hans;q=0.9",
    "Accept": "application/json, text/plain, */*"
  };

  // 不再手写 Host / Connection / Accept-Encoding，交给 Loon 的 HTTP 客户端处理
  $httpClient.get(
    {
      url: RANK_URL,
      headers: RANK_HEADERS,
      timeout: 15000,
      // 这是公开榜单接口，关闭自动 Cookie 罐，避免带入 B 站其它脚本的登录 Cookie
      "auto-cookie": false
    },
    function (error, response, data) {
      if (error) {
        console.log("bilibili星榜请求失败: " + String((error && (error.error || error.message)) || error));
        $done();
        return;
      }

      var body = data == null ? "" : String(data);
      var obj;
      try {
        obj = JSON.parse(body);
      } catch (e) {
        console.log("bilibili星榜响应解析失败: " + body.slice(0, 300));
        $done();
        return;
      }

      var output = "";
      var notificationBody = "";
      var firstMediaCover = "";
      var list = obj && obj.data && obj.data.rank_media_list;
      if (Array.isArray(list)) {
        list.forEach(function (item, index) {
          var title = item.media_title;
          var styles = (Array.isArray(item.media_style_list) ? item.media_style_list : [])
            .map(function (style) { return style.name; })
            .join(", ");
          var category = item.category_name;

          output += (index + 1) + ". " + title + " [" + category + "]\n   - " + styles + "\n\n";
          notificationBody += (index + 1) + ". " + title + " (" + styles + ") - " + category + "\n";

          if (index === 0) firstMediaCover = item.media_cover;
        });
      }

      var status = response ? (response.status !== undefined ? response.status : response.statusCode) : "";
      console.log(status + "\n\n" + output);

      if (firstMediaCover) {
        $notification.post(RANK_TITLE, RANK_SUBTITLE, notificationBody, { mediaUrl: firstMediaCover });
      } else {
        $notification.post(RANK_TITLE, RANK_SUBTITLE, notificationBody);
      }
      $done();
    }
  );
})();
