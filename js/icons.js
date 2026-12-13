/* 9XEK PDF Studio - icon set (simple stroke icons drawn on a 24x24 grid) */
(function () {
'use strict';
const PS = window.PS;

const I = {
  open: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  save: 'M5 3h11l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 3v5h7V3M7 21v-7h10v7',
  saveas: 'M5 3h11l4 4v5M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M8 3v5h7V3M15 21l1-4 5-5 3 3-5 5z',
  print: 'M7 8V3h10v5M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M7 14h10v7H7z',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5',
  up: 'm6 15 6-6 6 6', down: 'm6 9 6 6 6-6', left: 'm15 6-6 6 6 6', right: 'm9 6 6 6-6 6',
  first: 'M17 6l-6 6 6 6M7 5v14', last: 'm7 6 6 6-6 6M17 5v14',
  x: 'M6 6l12 12M18 6 6 18', check: 'm5 12 5 5 9-10', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  hand: 'M8 13V6a1.5 1.5 0 0 1 3 0v5m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v6m0-3a1.5 1.5 0 0 1 3 0v6a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3.5L4.3 15a1.6 1.6 0 0 1 2.5-2L8 14.5',
  cursor: 'M5 3l14 7-6 2-2 6z',
  seltext: 'M9 4h2a1 1 0 0 1 1 1 1 1 0 0 1 1-1h2M9 20h2a1 1 0 0 0 1-1 1 1 0 0 0 1 1h2M12 5v14',
  text: 'M5 7V4h14v3M12 4v16M9 20h6',
  edittext: 'M4 6V4h10v2M9 4v12M7 16h4M14 20l1-4 5-5 3 3-5 5z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  rect: 'M4 6h16v12H4z', ellipse: 'M12 5c5 0 9 3 9 7s-4 7-9 7-9-3-9-7 4-7 9-7z',
  line: 'M5 19 19 5', arrow: 'M5 19 19 5M10 5h9v9',
  pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  highlight: 'M9 14l-2 5h5l1-2M9 14l7-9 4 3-7 9zM3 21h18',
  underline: 'M7 4v7a5 5 0 0 0 10 0V4M5 20h14',
  strike: 'M4 12h16M8 7a4 3 0 0 1 8 0M16 16a4 3 0 0 1-8 0',
  squiggly: 'M7 4v6a5 5 0 0 0 10 0V4M4 20q2-3 4 0t4 0 4 0 4 0',
  note: 'M4 5h16v11H10l-4 4v-4H4zM8 9h8M8 12h5',
  stamp: 'M9 4h6l-1 6h4v5H6v-5h4zM5 19h14',
  sign: 'M3 17c3-6 5-10 7-10s-2 10 0 10 3-5 5-5 1 4 3 4 2-1 3-2M3 21h18',
  eraser: 'M8 19 3 14 13 4l7 7-8 8zM8 9l7 7M10 20h10',
  crop: 'M7 3v14h14M3 7h14v14',
  redact: 'M4 5h16v14H4zM4 10h16v4H4z',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  unlock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.500-1-8-4-8-9V6zM9 12l2 2 4-4',
  pages: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  rotcw: 'M20 12a8 8 0 1 1-3-6.200M20 4v5h-5', rotccw: 'M4 12a8 8 0 1 0 3-6.200M4 4v5h5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  extract: 'M6 3h8l4 4v6M6 3v18h6M14 3v4h4M15 18h7M19 15l3 3-3 3',
  split: 'M12 3v18M5 7H3v10h2M19 7h2v10h-2M8 9l-3 3 3 3M16 9l3 3-3 3',
  merge: 'M4 4h6v6H4zM14 14h6v6h-6zM7 10v4a3 3 0 0 0 3 3h4',
  newdoc: 'M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4',
  fieldtext: 'M3 7h18v10H3zM7 10v4M6 10h2M6 14h2',
  checkbox: 'M4 4h16v16H4zM8 12l3 3 5-6',
  radio: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  dropdown: 'M3 7h18v10H3zM14 11l2 2 2-2',
  listbox: 'M4 4h16v16H4zM4 9h16M4 14h16',
  button: 'M3 8h18v8H3zM8 12h8',
  bookmark: 'M7 3h10v18l-5-4-5 4z',
  comment: 'M4 5h16v11H10l-4 4v-4H4z',
  attach: 'M20 11l-8 8a5 5 0 0 1-7-7l8-8a3.500 3.500 0 0 1 5 5l-8 8a2 2 0 0 1-3-3l7-7',
  thumbs: 'M4 4h6v7H4zM4 14h6v6H4zM13 5h7M13 9h7M13 15h7M13 19h7',
  zoomin: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5M11 8v6M8 11h6',
  zoomout: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5M8 11h6',
  fitwidth: 'M4 5h16v14H4zM7 12h10M9 10l-2 2 2 2M15 10l2 2-2 2',
  fitpage: 'M6 3h12v18H6zM12 7v10M10 9l2-2 2 2M10 15l2 2 2-2',
  fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  download: 'M12 4v11M7 11l5 5 5-5M4 20h16',
  export: 'M12 15V4M7 8l5-5 5 5M4 14v6h16v-6',
  ocr: 'M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4M8 9h8M8 12h8M8 15h5',
  compare: 'M4 4h6v16H4zM14 4h6v16h-6zM10 9h4M10 15h4',
  compress: 'M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5',
  watermark: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  header: 'M4 4h16v16H4zM4 9h16M8 6.500h5',
  footer: 'M4 4h16v16H4zM4 15h16M8 17.500h5',
  hash: 'M9 4 7 20M17 4l-2 16M4 9h17M3 15h17',
  background: 'M4 4h16v16H4zM4 14l6-6 10 10M14 4l6 6',
  ruler: 'M3 16 16 3l5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2',
  speak: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11',
  stop: 'M6 6h12v12H6z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.500v.500',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1 1-1 1.700M12 17v.500',
  more: 'M5 10.800a1.200 1.200 0 1 0 0 2.400 1.200 1.200 0 0 0 0-2.400zM12 10.800a1.200 1.200 0 1 0 0 2.400 1.200 1.200 0 0 0 0-2.400zM19 10.800a1.200 1.200 0 1 0 0 2.400 1.200 1.200 0 0 0 0-2.400z',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5',
  cert: 'M5 4h14v10H5zM8 8h8M8 11h5M9 14v6l3-2 3 2v-6',
  clean: 'M10 3l1.500 4L15 8.500 11.500 10 10 14l-1.500-4L5 8.500 8.500 7zM17 13l1 2.500 2.500 1-2.500 1-1 2.500-1-2.500-2.500-1 2.500-1z',
  flatten: 'M12 4l8 4-8 4-8-4zM4 14h16M4 18h16',
  bold: 'M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z',
  italic: 'M10 4h8M6 20h8M14 4l-4 16',
  alignl: 'M4 6h16M4 10h10M4 14h16M4 18h10', alignc: 'M4 6h16M7 10h10M4 14h16M7 18h10', alignr: 'M4 6h16M10 10h10M4 14h16M10 18h10',
  front: 'M8 8h12v12H8zM4 4h8v2M4 4v8h2', back: 'M4 4h12v12H4zM18 12h2v8h-8v-2',
  word: 'M6 3h8l4 4v14H6zM14 3v4h4M8.500 12l1.200 5 1.800-4 1.800 4 1.200-5',
  excel: 'M6 3h8l4 4v14H6zM14 3v4h4M9.500 12l5 5M14.500 12l-5 5',
  ppt: 'M6 3h8l4 4v14H6zM14 3v4h4M10 17v-5h2.500a1.500 1.500 0 0 1 0 3H10',
  txt: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 15h6M9 18h3',
  imgfile: 'M6 3h8l4 4v14H6zM14 3v4h4M8 18l3-4 2 2 1.500-2L17 18z',
  props: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4',
  dots: 'M12 5h.010M12 12h.010M12 19h.010',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  cross: 'M6 6l12 12M18 6 6 18', dot: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  tick: 'm5 12 5 5 9-10',
  duplicate: 'M9 9h11v11H9zM5 15H4V4h11v1M14.500 12v5M12 14.500h5',
  reverse: 'M7 4v16M4 7l3-3 3 3M17 20V4M14 17l3 3 3-3',
  web: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  key: 'M14 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM9.500 14.500 3 21M6 18l2 2',
  panel: 'M4 4h16v16H4zM9 4v16', panelr: 'M4 4h16v16H4zM15 4v16',
  grip: 'M9 6h.010M15 6h.010M9 12h.010M15 12h.010M9 18h.010M15 18h.010',
  recent: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 3',
  whiteout: 'M4 6h16v12H4zM8 10h8v4H8z',
};

PS.icons = I;
PS.icon = function (name, size) {
  const span = document.createElement('span');
  span.className = 'ico';
  const d = I[name] || I.doc;
  const s = size || 18;
  span.innerHTML = '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>';
  return span;
};
PS.fillIcons = function (root) {
  for (const e of PS.$$('[data-ico]', root)) {
    if (e.dataset.icoDone) continue;
    e.dataset.icoDone = '1';
    e.appendChild(PS.icon(e.dataset.ico).firstChild);
    e.classList.add('ico');
  }
};
})();
