## 第一章：雨夜来客 {#chapter1}

### 山庄门前 {#arrival}

黄昏时分，雾气从山谷里一层层漫上来，把雾隐庄的铁门裹得只剩一个模糊的轮廓。

你叩响门环。片刻后，一个头发花白的老管家探出身来。

“先生是……？”

“我姓沈，收到陈先生的信。”

{{input "string" name="沈先生"}}

老管家点点头，侧身让路：“老爷吩咐过，近日会有贵客。请随我来。老朽姓王，是庄上的管家。”

你踏进门槛，身后的铁门吱呀一声合上了。

{{#nav "chapter1.livingroom"}}跟着王管家走进客厅{{/nav}}

### 客厅众生 {#livingroom}

客厅里已经有三位客人。

壁炉边坐着个穿西装的瘦长男人，端着白兰地却不喝，正用手指慢慢转着杯脚。他叫赵铭远，是陈怀远二十年的生意合伙人。

沙发另一头坐着陈太太。她穿墨绿色旗袍，背挺得很直，目光落在炉火上，像没听见有人进来。

靠窗站着个扎辫子的姑娘，是庄上的佣人阿莲。她双手绞在一起，看见你便匆匆低下头。

王管家向众人介绍：“这位是{{name}}，老爷请来的贵客。”

“陈先生呢？”你问。

“老爷在书房处理事务，晚些下来。”王管家说。

你坐下来等。座钟敲过九下，陈怀远仍没有出现。陈太太终于皱眉：“老王，上去看看。”

王管家应声上楼。没过多久，楼上传来一声惊叫。

{{#nav "chapter1.body"}}冲上楼梯{{/nav}}

### 书房命案 {#body}

书房的门从里面反锁着。王管家脸色惨白地站在门口，说敲了许久没人应，刚刚用备用钥匙打开了门。

陈怀远伏在书桌上，后脑有一处钝器击伤，人已经凉了。桌面上摆着台灯、茶盏、账册和一只镇纸留下的圆形印痕——镇纸不见了。

窗户从内侧插着铁栓，窗台上的薄灰完整无损。门锁没有被撬的痕迹。

*一扇从里面锁住的门，一扇从里面插好的窗，一间不折不扣的密室。*{.lr-clue}

{{#nav "chapter1.investigate"}}开始勘察书房{{/nav}}

### 勘察书房 {#investigate}

你站在书房中央，把已经记下的线索在心里过了一遍：

*已记录：{{clueList}}*{.lr-note}

{{#unless checkedDoor}}
{{#nav "chapter1.investigate-door"}}检查房门{{/nav}}
{{/unless}}
{{#unless checkedWindow}}
{{#nav "chapter1.investigate-window"}}检查窗户{{/nav}}
{{/unless}}
{{#unless checkedDesk}}
{{#nav "chapter1.investigate-desk"}}检查书桌{{/nav}}
{{/unless}}
{{#nav "chapter1.study-findings"}}回到房间中央，重新审视整间书房{{/nav}}

### 房门 {#investigate-door}

{{set checkedDoor=true}}
{{set clues=(eval "clues.includes('门锁') ? clues : clues.concat('门锁')")}}

你蹲下来仔细查看门锁。铜质暗锁结构完好，锁扣周围没有刮痕，门缝窄得塞不进一把钥匙。门确实是从里面锁上的。

{{#nav "chapter1.investigate"}}回到书房中央{{/nav}}

### 窗户 {#investigate-window}

{{set checkedWindow=true}}
{{set clues=(eval "clues.includes('窗栓') ? clues : clues.concat('窗栓')")}}

窗户从内侧用铁栓插紧，窗台上的灰均匀完整。你拉开窗帘检查玻璃，也没有发现破损或从外面拨动铁栓的痕迹。

{{#nav "chapter1.investigate"}}回到书房中央{{/nav}}

### 书桌 {#investigate-desk}

{{set checkedDesk=true}}
{{set clues=(eval "clues.includes('账册') ? clues : clues.concat('账册')")}}

你翻开桌上的账册。最近三个月有五笔大额支出，收款人都被墨笔涂掉，页边却有陈怀远的小字批注：“赵，私支，待问。”

桌角原本放着一只铜镇纸，如今只剩一圈干净的圆印。

*一个家财万贯的人不会自己砸破自己的后脑。凶手一定来过，而且是从某个你没看见的地方离开的。*{.lr-clue}

{{#nav "chapter1.investigate"}}回到书房中央{{/nav}}

### 密室破局 {#study-findings}

{{set clues=(eval "clues.includes('暗门') ? clues : clues.concat('暗门')")}}
{{set clues=(eval "clues.includes('袖扣') ? clues : clues.concat('袖扣')")}}

你的目光停在书架和墙壁的接缝上。那里有一道极细的擦痕，从地板延伸到一人高的位置。

你伸手推了推书架。整面书柜无声地向内转开，露出一条仅容一人侧身通过的窄梯。

梯角躺着一枚琥珀色袖扣，背面刻着一个字母：**Z**。

*赵铭远的西装袖口，恰好少了一枚扣子。*{.lr-clue}

{{#nav "chapter1.chapter1-end"}}回到客厅，封锁现场{{/nav}}

### 封锁现场 {#chapter1-end}

你回到客厅，把死讯告诉了所有人。

赵铭远猛地站起来，酒杯差点脱手：“怎么可能！怀远他——”他的右手下意识按住了西装袖口。

陈太太没有抬头，只是交握的手指关节发了白。阿莲捂住嘴，眼泪一下子涌出来。王管家站在门口，脸色灰白。

“在事情查清之前，请各位留在庄里。”你说。

{{#nav "chapter2.passage"}}重新回到密道{{/nav}}
