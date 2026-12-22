const defs = `<defs>
  <linearGradient id="plumage" x2="0.4" y2="1"><stop stop-color="#3a201b"/><stop offset="0.75" stop-color="#291411"/><stop offset="1" stop-color="#1b0c0b"/></linearGradient>
  <linearGradient id="ivory" x2="0.6" y2="1"><stop stop-color="#fff5e7"/><stop offset="1" stop-color="#f2e3ce"/></linearGradient>
  <linearGradient id="talon" x2="0.7" y2="1"><stop stop-color="#7a4032"/><stop offset="0.4" stop-color="#4a251e"/><stop offset="1" stop-color="#2a1210"/></linearGradient>
  <g id="feet" fill="url(#talon)">
    <path d="M575 1110C544 1080 497 1117 493 1162C489 1210 523 1233 554 1173Z"/>
    <path d="M550 1171C555 1106 609 1077 637 1123Q648 1140 644 1168C643 1176 622 1164 614 1176C593 1232 544 1222 550 1171Z"/>
  </g>
</defs>`;

export function owl({ gaze = 1, lift = 0 } = {}) {
  const dx = (gaze - 1) * 34;
  const dy = lift * 26;
  return `${defs}
  <path fill="url(#plumage)" d="M500 522C630 421 770 360 906 372C946 330 996 239 1030 192Q1052 157 1076 187C1127 243 1149 327 1142 424C1246 498 1302 618 1290 760C1274 962 1150 1106 968 1150C800 1190 620 1194 508 1121C340 1003 309 828 363 707C295 661 270 579 274 507Q274 469 311 479C377 495 439 512 500 522Z"/>
  <g fill="url(#ivory)">
    <path d="M403 839C455 736 490 654 581 639C676 623 763 700 763 804C763 912 680 985 582 975C532 970 464 910 409 872Q390 860 403 839Z"/>
    <path d="M796 692C802 590 873 510 963 514C1024 516 1096 584 1154 624Q1168 636 1158 653C1111 747 1057 858 962 861C865 866 789 788 796 692Z"/>
  </g>
  <g fill="#100c0c" transform="translate(${dx} ${dy})">
    <ellipse cx="677.5" cy="790.5" rx="84.5" ry="87.5"/>
    <ellipse cx="1034.5" cy="647.5" rx="84.5" ry="82.5"/>
  </g>
  <path fill="#ff8200" d="M832 856L889 891Q905 901 892 921L859 986Q850 1007 831 997L772 957Q758 949 768 931L804 863Q812 845 832 856Z"/>
  <use href="#feet"/><use href="#feet" x="370"/>`;
}
export const owlBox = '240 150 1080 1080';
