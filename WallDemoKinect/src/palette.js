// ─── Colours ────────────────────────────────────────────────────────────────
// Les Couleurs Le Corbusier as offered by JUNG (hex values estimated from photos; replace with official values).
// See DESIGN.md for how and where each colour is used.
export const LC = {
  noirIvoire:          '#23232b', // 4320E noir d'ivoire
  blancIvoire:         '#ece6d3', // 4320B blanc ivoire
  rougeVermillon31:    '#a8172a', // 32090 rouge vermillon 31
  ombreNaturelle31:    '#4a463f', // 32140 ombre naturelle 31
  ombreNaturelleClaire:'#a39c94', // 32142 ombre naturelle claire
  rougeVermillon59:    '#b71c25', // 4320A rouge vermillon 59
  vertOliveVif:        '#8f8f1a', // 4320F vert olive vif
  terreOmbreBrulee59:  '#2e2826', // 4320J terre d'ombre brûlée 59
  bleuOutremer59:      '#1f3fbf', // 4320K bleu outremer 59
  orangeVif:           '#c4391c', // 4320S orange vif
  bleuOutremerFonce:   '#1c2556', // 4320T bleu outremer foncé
  bleuCeruleen31:      '#1f6a8e', // 32030 bleu céruléen 31
};

// Themes: dark (noir d'ivoire) or light (blanc ivoire), switched with T.
// shadow: what particles fade into · light: highlight colour · ink: lines on the overlay (r,g,b)
// shadowMix: how far shadows sink into the background · boost: brightness of the lit side
export const THEMES = {
  dark:  { shadow: '#18181e', light: '#f7f2e4', ink: '236,230,211', shadowMix: 0.2, boost: 1.3 },
  light: { shadow: LC.noirIvoire, light: '#f7f2e4', ink: '35,35,43', shadowMix: 0.35, boost: 1.0 },
};
