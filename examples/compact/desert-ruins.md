---
title: 沙海遗踪
scope:
  explorerName: 探险者
  health: 100
  knowledge: 0
  inventory: []
---

# 沙海遗踪

<style>
  .sand-clue { color: #2471a3; font-style: italic; }
  .sand-relic { color: #b9770e; font-weight: bold; }
  .sand-whisper { color: #6c3483; }
</style>

_风从沙丘背面翻过来，带着干燥的土腥味。你站在最后一片绿洲的边缘，手里攥着一张卷了边的羊皮地图。_

_地图尽头画着一座城：楼陀罗。传说城里有一只石盒，能听见人最想实现的愿望。地图背面只有一行褪色的字：_

> “许愿之前，先听清楚代价。”

## 第一章：沙漠边缘 {#chapter1}

### 绿洲镇 {#oasis-town}

绿洲镇只有两口井、十几间土坯房。井边坐着个抽旱烟的老人，看见你手里的地图，抬了抬下巴。

“找楼陀罗？”他叫老韩，年轻时给人带过路，“三十年没人走那条线了。”

你报上名字。

{{input "string" explorerName="探险者"}}

“老规矩，进沙漠只能带一样东西。”老韩把四样东西摆在沙地上，“挑吧。”

- **水袋**{.sand-relic}：清水，能救命。
- **星盘**{.sand-relic}：夜里靠星象辨方向，也能读懂遗迹里的星图。
- **麻绳**{.sand-relic}：结实的一卷粗绳。
- **短刀**{.sand-relic}：旧，但刀锋磨得很亮。

{{#nav "chapter1.pick-water"}}带上水袋{{/nav}}
{{#nav "chapter1.pick-compass"}}带上星盘{{/nav}}
{{#nav "chapter1.pick-rope"}}带上麻绳{{/nav}}
{{#nav "chapter1.pick-knife"}}带上短刀{{/nav}}

### 带上水袋 {#pick-water}

{{set inventory=(eval "inventory.concat('水袋')")}}

你掂了掂水袋，沉甸甸的。老韩点点头：“沙漠里，别的都能省，水不能。”

{{#nav "chapter1.sandstorm"}}天亮出发{{/nav}}

### 带上星盘 {#pick-compass}

{{set inventory=(eval "inventory.concat('星盘')")}}

铜制星盘的背面刻着一圈古字，你不认得。老韩说：“夜里对着北斗，别让沙子迷了眼。”

{{#nav "chapter1.sandstorm"}}天亮出发{{/nav}}

### 带上麻绳 {#pick-rope}

{{set inventory=(eval "inventory.concat('麻绳')")}}

你把麻绳盘好背在肩上。老韩敲了敲拐杖：“遗迹里的石头靠不住，有根绳子多条命。”

{{#nav "chapter1.sandstorm"}}天亮出发{{/nav}}

### 带上短刀 {#pick-knife}

{{set inventory=(eval "inventory.concat('短刀')")}}

刀柄被手汗沁得发亮。老韩说：“跟了我二十年，撬过门，也砍过蝎子。给我留着。”

{{#nav "chapter1.sandstorm"}}天亮出发{{/nav}}

### 沙暴 {#sandstorm}

{{set :hasWater=(eval "inventory.includes('水袋')")}}
{{set :hasCompass=(eval "inventory.includes('星盘')")}}
{{set health=(eval "hasWater ? health : Math.max(0, health - 20)")}}
{{set knowledge=(eval "hasCompass ? knowledge + 1 : knowledge")}}

{{explorerName}}，第三天午后，南边的天际线突然黑了。

一堵沙墙贴着地面推过来，风里全是碎石的响声。你伏在沙丘背风的一面，用外衣裹住口鼻。

{{#if hasWater}}
沙暴从你身上碾过去。等风停了，你从沙里挣出来，喉咙干的冒火，却还有半袋水能润一润嗓子。
{{else}}
沙暴从你身上碾过去。等你从沙里挣出来，嘴唇已经裂开了，每咽一口唾沫都像吞下一把沙子。
{{/if}}

{{#if hasCompass}}
入夜后你掏出星盘，对着云缝里的北斗校正方向。指针稳稳停在北方——你没有走偏。
{{else}}
天黑后你只能凭感觉往前。等看见第一块方石时，你已经多绕了半天的路。
{{/if}}

脚下的沙子越来越薄，露出切割整齐的石阶。石阶向下，通向一个被风沙半掩的洞口。

*楼陀罗到了。*{.sand-clue}

{{#nav "chapter2.corridor"}}走进洞口{{/nav}}

## 第二章：地下迷宫 {#chapter2}

### 石廊 {#corridor}

石阶有一百多级，越往下越凉。尽头的长廊里，地面铺着严丝合缝的石砖，唯独前方有一小片砖颜色略深。

你蹲下看了一会儿。

*砖缝里没有积灰，边缘还有新鲜的擦痕。*{.sand-clue}

{{#nav "chapter2.trap-room"}}踩上去试试{{/nav}}
{{#nav "chapter2.mural-hall"}}贴着墙绕开{{/nav}}

### 机关室 {#trap-room}

砖面刚陷下去半寸，廊柱里就响起了机括转动的声音。两侧墙上弹出成排的箭孔。

你只有一瞬间可以决定怎么躲。

{{#nav "chapter2.dodge"}}伏身翻滚{{/nav}}
{{#nav "chapter2.run"}}冲向长廊尽头{{/nav}}

### 伏身翻滚 {#dodge}

{{set :hasRope=(eval "inventory.includes('麻绳')")}}
{{set health=(eval "hasRope ? Math.max(0, health - 5) : Math.max(0, health - 15)")}}

你贴着地面滚向墙根。箭矢从头顶擦过去，钉在身后的石砖上。

{{#if hasRope}}
背上的麻绳替你挡了一下，一支箭缠进绳圈里，没伤到皮肉。等机关停下，你解开绳子，继续往前。
{{else}}
一支箭擦破了你的左肩。你撕下衣角随便缠了两圈，等箭雨停下才站起来。
{{/if}}

石廊尽头有一扇半掩的石门。

{{#nav "chapter2.mural-hall"}}推开石门{{/nav}}

### 冲向尽头 {#run}

{{set health=(eval "Math.max(0, health - 25)")}}

你拔腿就跑。箭矢追着你的脚跟，有一支划开了小腿。你扑进石门后的阴影里，喘了好一会儿才直起腰。

{{#nav "chapter2.mural-hall"}}打量眼前的房间{{/nav}}

### 壁画厅 {#mural-hall}

{{set knowledge=(eval "knowledge + 1")}}

这是一间圆形大厅，墙上画着一圈彩色壁画：绿洲、河流、祭坛，还有一个双手高举的人。

最后一幅画里，那个人把一只小小的石盒放进祭坛，头顶悬着一只流泪的眼睛。画下刻着一行古字，你勉强读出其中三个词：

*“守”“祭”“永生”。*{.sand-clue}

你忽然明白，这座城不是在守护宝藏，而是在守护一个承诺。

{{#nav "chapter3"}}继续往里走{{/nav}}

## 第三章：遗迹核心 {#chapter3}

出了壁画厅，长廊分成两条。

左边热浪扑面，石壁上映着橘红色的光；右边阴凉安静，风里带着一点陈旧的檀香味。

{{#if (eval "knowledge >= 2")}}
*你想起壁画里的“守”与“祭”。左边那股热气不像是自然形成的，右边则像通往祭祀之地。*{.sand-clue}
{{/if}}

{{#nav "chapter3.left-path"}}走左边，去热浪深处{{/nav}}
{{#nav "chapter3.right-path"}}走右边，去檀香尽头{{/nav}}

### 熔火深渊 {#left-path}

通道尽头是一片翻涌的岩浆湖。湖心石台上立着一只暗灰色的石盒，表面没有一道接缝，周围的热浪把空气烤得发颤。

石台离岸边三十步，中间只有几块窄得落不下半只脚的浮石。

{{#nav "chapter3.take-box"}}设法过去取石盒{{/nav}}
{{#nav "chapter3.skip-box"}}太危险，绕路离开{{/nav}}

### 取石盒 {#take-box}

{{set :hasRope=(eval "inventory.includes('麻绳')")}}
{{set health=(eval "hasRope ? Math.max(0, health - 10) : Math.max(0, health - 30)")}}
{{set inventory=(eval "inventory.concat('石盒')")}}

{{#if hasRope}}
你把麻绳系在石柱上，借着绳子的力道跳过浮石。石台近在眼前，你一把抱住石盒，再拽着绳子荡回岸边。
{{else}}
你踩着浮石往前跳，最后一步几乎踏空，手掌按在滚烫的石台上，才把石盒抱进怀里。等你退回岸边，手心已经烫出了水泡。
{{/if}}

石盒很轻。隔着石壁，你听见里面传来极轻的一声响，像有人在很远的地方敲了一下钟。

{{#nav "chapter3.guardian"}}沿石壁继续深入{{/nav}}

### 绕过石盒 {#skip-box}

你盯着湖心的石盒看了一会儿，最终退后两步，沿岩壁上的窄路绕了过去。

身后热浪翻涌，石盒没有动。

{{#nav "chapter3.guardian"}}继续深入{{/nav}}

### 祭祀大厅 {#right-path}

{{set knowledge=(eval "knowledge + 1")}}
{{set :hasKnife=(eval "inventory.includes('短刀')")}}

石廊尽头是一扇石门，门上浮雕着一只睁开的眼睛。眼睛下方有个菱形凹槽，里面卡着一枚暗红色的珠子。

{{#if hasKnife}}
你用刀尖探进凹槽，轻轻一撬，珠子滚落进掌心。珠子是温热的，内部像有一缕光在缓缓游动。

{{set inventory=(eval "inventory.concat('赤珠')")}}
{{else}}
你伸手进去摸了摸，珠子圆润光滑，却卡得很紧，指甲抠不出来。你只好收回手。
{{/if}}

门后是一条向下的阶梯，尽头隐约有石像的影子。

{{#nav "chapter3.guardian"}}走下阶梯{{/nav}}

### 守墓者 {#guardian}

{{set :hasPearl=(eval "inventory.includes('赤珠')")}}
{{set :hasBox=(eval "inventory.includes('石盒')")}}
{{set :knowsPattern=(eval "knowledge >= 2")}}

大厅正中立着一尊两倍于常人的石像，双手按剑，胸口嵌着一个菱形凹槽。

{{#if hasPearl}}
你举起赤珠。珠子靠近石像时亮了起来，像一团被点燃的火。你把它按进胸口凹槽——整座大厅响起低沉的嗡鸣，石像从胸口开始裂开，化作一堆碎石。
{{else if hasBox}}
你怀里的石盒轻轻震了一下。石像仿佛听见了那声钟响，缓缓向侧面移开，露出身后的通道。
{{else if knowsPattern}}
你想起壁画上的手掌。你张开五指，按向石像胸前的五个光点。石头沉默了一瞬，随后龟裂剥落，露出身后的通道。
{{else}}
石像抬起石剑，剑锋在你面前半尺处停住。你被那股风逼得后退一步，只好侧身从剑下硬挤过去，肋骨撞在石座上，疼得眼前发黑。

{{set health=(eval "Math.max(0, health - 20)")}}
{{/if}}

通道尽头有一间小小的石室，门没有关。

{{#nav "chapter3.treasure-room"}}走进石室{{/nav}}

### 宝藏室 {#treasure-room}

{{set :canTrue=(eval "knowledge >= 3")}}
{{set :canGood=(eval "health >= 50 && knowledge >= 1")}}
{{set :itemCount=(eval "inventory.length")}}

石室里只有一张石桌、一面铜镜和一卷摊开的竹简。竹简上的墨迹还是湿的：

> “石盒能实现愿望，也会收走相应的代价。想好再开口。它从不撒谎。”

{{#each inventory}}
- 行囊里有：{{this}}
{{/each}}

生命：{{health}}　知识：{{knowledge}}　行囊：{{itemCount}} 件

{{#if canTrue}}
你已经读懂了壁画里“守”与“祭”的含义。你知道这座城为何存在，也知道愿望的代价从哪里来。

{{#nav "ending-true"}}在石盒前说出你的愿望{{/nav}}
{{/if}}

{{#if canGood}}
你一路撑到了这里，虽然还有许多没弄明白的东西，但至少知道什么该拿、什么该放。

{{#nav "ending-good"}}许一个有分寸的愿望{{/nav}}
{{/if}}

{{#nav "ending-bad"}}许一个能让你拥有一切的愿望{{/nav}}

## 真结局：楼陀罗的读者 {#ending-true}

你把双手放在石盒上，说的不是财富，也不是永生。

“我想知道楼陀罗的故事。”

铜镜慢慢亮了起来。镜面里，几千年前的楼陀罗从绿洲中升起；然后河流改道，城墙风化，最后一位祭司把竹简放进石盒，合上铜镜。

*原来整座城，就是上一个许愿者留下的代价。*{.sand-whisper}

你收回手，把竹简卷好，却没有带走石盒。你从遗迹另一头找到了出口。天亮时，风沙已经停了，远处的沙丘像一片安静的海。

{{#nav null}}合上地图{{/nav}}

## 好结局：沙海生还 {#ending-good}

你对着石盒想了很久，最后只说：“让我平安回到绿洲。”

石盒亮了一下，像一盏油灯被风吹得晃了晃，又暗了下去。

你沿原路回到地面时，天边刚发白。身后，楼陀罗的入口已经被夜风填平了一半。你摸了摸口袋里的行囊，里面还留着这一路走来的东西。

*有些愿望不需要太大，够你走回家就好。*{.sand-clue}

{{#nav null}}合上地图{{/nav}}

## 坏结局：石盒的代价 {#ending-bad}

你说得很急，生怕它听不清：你要数不清的财宝，要所有人都仰望你，要这座城重新属于你。

石盒亮起刺眼的光。你下意识闭上眼睛，却仍能看见自己手骨的影子。

光灭的时候，遗迹里安静得没有一丝风。石桌上多了一只石盒，铜镜里映出一个陌生人，正朝镜面伸出双手。

*许多年后，又有人带着一张羊皮地图走进了沙漠。*{.sand-whisper}

{{#nav null}}合上地图{{/nav}}
