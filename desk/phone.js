"use strict";
// The phone is only a camera: it sends photos and shows whether they arrived and can be read.
$("#cam").onclick = () => $("#fcam").click();
function draw() {
  const up = [...ups.values()], left = up.filter(u => !u.err && !u.sent).length, n = S ? S.photos.length : 0;
  $("#status").textContent = left ? `上傳中，剩 ${left} 張` : up.some(u => u.err) ? "有照片沒傳成功" : n ? `${n} 張都在電腦上了` : "題目卷和答案卷都要拍";
}
setInterval(draw, 500);
