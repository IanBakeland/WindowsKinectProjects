// References to the HTML elements of the info panel (index.html), shared by the modules that update them.
export const ui = {
  panel: document.getElementById('panel'),
  stats: document.getElementById('stats'),
  msg: document.getElementById('msg'),
  camBtn: document.getElementById('camBtn'),
  soundBtn: document.getElementById('soundBtn'),
  hint: document.getElementById('hint'),
};

export function setMsg(s) { ui.msg.textContent = s; }
