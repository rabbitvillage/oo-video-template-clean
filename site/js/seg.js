/*
 * 分段切換（目前只用在註冊／登入視窗上方的「註冊｜登入」）
 * 選中某一項時，把底下那塊標記移到它的位置。
 */
(function () {
  function place(seg, animate) {
    const blob = seg.querySelector('.seg__blob');
    const on = seg.querySelector('.seg__item.is-on');
    if (!blob || !on || !on.offsetWidth) return;
    if (!animate) blob.style.transition = 'none';
    blob.style.width = on.offsetWidth + 'px';
    blob.style.translate = on.offsetLeft + 'px 0';
    if (!animate) { void blob.offsetWidth; blob.style.transition = ''; }
  }

  function init(root) {
    (root || document).querySelectorAll('.seg').forEach((seg) => {
      if (seg.__seg) return;
      seg.__seg = true;
      seg.addEventListener('click', (e) => {
        const item = e.target.closest('.seg__item');
        if (!item || item.classList.contains('is-on')) return;
        seg.querySelectorAll('.seg__item').forEach((i) => {
          const on = i === item;
          i.classList.toggle('is-on', on);
          i.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        place(seg, true);
        seg.dispatchEvent(new CustomEvent('seg:change', { bubbles: true, detail: { name: seg.dataset.name, value: item.dataset.value } }));
      });
      new ResizeObserver(() => place(seg, false)).observe(seg);
      place(seg, false);
    });
  }

  window.Seg = { init };
})();
