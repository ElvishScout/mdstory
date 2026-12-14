---
title: MdStory · Visual Novel
scope:
  name: 旅人
assets:
  dawn: >-
    data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1600 900' preserveAspectRatio='xMidYMid slice'>
    <defs>
    <linearGradient id='sky' x1='0' y1='0' x2='0' y2='1'>
    <stop offset='0' stop-color='%23233a63'/>
    <stop offset='0.55' stop-color='%23e8836b'/>
    <stop offset='1' stop-color='%23ffd7a1'/>
    </linearGradient>
    </defs>
    <rect width='1600' height='900' fill='url(%23sky)'/>
    <circle cx='1120' cy='540' r='95' fill='%23fff1c9'/>
    <path d='M0 620 Q400 520 800 600 T1600 560 V900 H0 Z' fill='%235b6f8f'/>
    <path d='M0 700 Q300 620 620 700 T1600 680 V900 H0 Z' fill='%233f5573'/>
    <path d='M0 790 Q500 720 900 800 T1600 770 V900 H0 Z' fill='%23293a52'/>
    </svg>
  hall: >-
    data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1600 900' preserveAspectRatio='xMidYMid slice'>
    <defs>
    <linearGradient id='wall' x1='0' y1='0' x2='0' y2='1'>
    <stop offset='0' stop-color='%233b2a22'/>
    <stop offset='1' stop-color='%236b4a36'/>
    </linearGradient>
    <linearGradient id='floor' x1='0' y1='0' x2='0' y2='1'>
    <stop offset='0' stop-color='%232a1c16'/>
    <stop offset='1' stop-color='%2317100c'/>
    </linearGradient>
    <linearGradient id='beam' x1='0' y1='0' x2='0' y2='1'>
    <stop offset='0' stop-color='%23ffe6b0' stop-opacity='0.35'/>
    <stop offset='1' stop-color='%23ffe6b0' stop-opacity='0'/>
    </linearGradient>
    </defs>
    <rect width='1600' height='620' fill='url(%23wall)'/>
    <rect y='620' width='1600' height='280' fill='url(%23floor)'/>
    <rect x='620' y='150' width='360' height='330' rx='12' fill='%23cfe3f5'/>
    <path d='M800 150 V480 M620 315 H980' stroke='%233b2a22' stroke-width='10' fill='none'/>
    <path d='M620 480 H980 L1400 900 H700 Z' fill='url(%23beam)'/>
    <rect x='180' y='90' width='90' height='530' fill='%232b1d17'/>
    <rect x='1330' y='90' width='90' height='530' fill='%232b1d17'/>
    </svg>
  night: >-
    data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1600 900' preserveAspectRatio='xMidYMid slice'>
    <defs>
    <linearGradient id='sky' x1='0' y1='0' x2='0' y2='1'>
    <stop offset='0' stop-color='%230b1026'/>
    <stop offset='1' stop-color='%232a2f5c'/>
    </linearGradient>
    <mask id='crescent'>
    <rect width='1600' height='900' fill='white'/>
    <circle cx='1272' cy='190' r='70' fill='black'/>
    </mask>
    </defs>
    <rect width='1600' height='900' fill='url(%23sky)'/>
    <g fill='%23ffffff'>
    <circle cx='140' cy='120' r='2.5'/>
    <circle cx='320' cy='260' r='1.5'/>
    <circle cx='470' cy='90' r='2'/>
    <circle cx='610' cy='310' r='1.5'/>
    <circle cx='760' cy='150' r='3'/>
    <circle cx='880' cy='380' r='1.5'/>
    <circle cx='1010' cy='70' r='2'/>
    <circle cx='1090' cy='330' r='2.5'/>
    <circle cx='1450' cy='110' r='2'/>
    <circle cx='1520' cy='400' r='1.5'/>
    <circle cx='230' cy='430' r='2'/>
    <circle cx='540' cy='470' r='1.5'/>
    </g>
    <circle cx='1240' cy='210' r='70' fill='%23f4f0d8' mask='url(%23crescent)'/>
    <path d='M0 700 Q380 600 760 690 T1600 650 V900 H0 Z' fill='%2312182f'/>
    <path d='M0 790 Q520 720 960 800 T1600 760 V900 H0 Z' fill='%230a0d1c'/>
    </svg>
---

这是占位故事，只在模板开发模式下显示（没有注入故事数据时）。

点击画面任意位置翻页：没有输入和选项的 section 不会自动翻页。

{{background dawn}}

# 第一幕 {#act1}

{{background hall transition="fade"}}

翻页后，上一节的内容会被替换 —— 播放器不保留历史。

---

用 `---` 可以把一段话拆成好几页：每一页是一个无标题的 section，点击挨个展示。

文字始终显示在画面的中下方。

# 询问 {#ask}

怎么称呼你？{{input name=name}}

填好后点击画面继续。

# 问候 {#greet}

你好，{{name}}。

{{#nav "ending"}}走向结局{{/nav}} 或者 {{#nav "act1"}}回到第一幕{{/nav}}

# 结局 {#ending}

{{background night transition="fade"}}

故事到此结束。
