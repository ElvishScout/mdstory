## 第三章：各执一词 {#chapter3}

### 问询 {#interview}

你在偏厅里摆下纸笔。已经记录的线索：

*{{clueList}}*{.lr-note}

{{#unless askedZhao}}
{{#nav "chapter3.zhao"}}请赵铭远进来{{/nav}}
{{/unless}}
{{#unless askedWife}}
{{#nav "chapter3.wife"}}请陈太太进来{{/nav}}
{{/unless}}
{{#unless askedButler}}
{{#nav "chapter3.butler"}}请王管家进来{{/nav}}
{{/unless}}
{{#nav "chapter4.accusation"}}不再问话，召集众人{{/nav}}

### 赵铭远 {#zhao}

{{set askedZhao=true}}

赵铭远在太师椅上坐下，点了一支烟。

“我和怀远是十年的老搭档。最近他背着我做一笔生意，账上几笔钱去向不明。我今晚七点半是去过书房，问他钱的事，说完就下楼了。”

“之后呢？”

“一直待在客厅。”他弹了弹烟灰，语气很稳，“陈太太可以作证。”

你的目光落到他的右袖口。那里空着一个扣眼。他察觉到你的视线，迅速把右手放到了扶手上。

{{#nav "chapter3.interview"}}问完了，回到偏厅{{/nav}}

### 陈太太 {#wife}

{{set askedWife=true}}
{{set clues=(eval "clues.includes('证词') ? clues : clues.concat('证词')")}}

陈太太坐下来，很久没有开口。

“八点二十左右，我在后院透气。”她终于说，“雾很大，但我看见一个人从储物间的后门出来，沿着墙根绕到客厅侧门。他走得很急，袖口上全是泥。”

“是谁？”

“赵铭远。”她抬起眼，“他右手袖口少了一枚扣子，我记得很清楚。”

“你为什么刚才不说？”

她淡淡地笑了一下：“我丈夫书房里藏着什么，我早就知道。他防着所有人，包括我。我懒得替他着急。”

{{#nav "chapter3.interview"}}回到偏厅{{/nav}}

### 王管家 {#butler}

{{set askedButler=true}}

王管家没有坐。他垂着手站在灯下，声音很低。

“赵先生三个月里从账上支走了五笔钱，老爷发现了，原定今晚和他摊牌。老爷下午还让我给城里的律师打电话，说若是谈不拢，明天一早就去告他。”

“赵铭远知道书房后有密道吗？”

“老朽不知道。他来过庄里许多次，书房只有老爷能进……但上个月他有一回在书房外站了很久，老朽当时没在意。”

{{#nav "chapter3.interview"}}回到偏厅{{/nav}}
