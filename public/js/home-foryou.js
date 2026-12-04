/* public/js/home-foryou.js
 * "Para ti" band (views/public/home/_forYou.pug): greeting by local time of day.
 */
(function () {
  'use strict';
  var head = document.querySelector('.ox-fy__greet');
  if (!head) return;
  var h = new Date().getHours();
  var which = h >= 5 && h < 12 ? 'morning' : (h >= 12 && h < 19 ? 'afternoon' : 'evening');
  var target = head.querySelector('[data-greet="' + which + '"]');
  if (!target) return;
  head.querySelectorAll('[data-greet]').forEach(function (el) { el.hidden = el !== target; });
})();
