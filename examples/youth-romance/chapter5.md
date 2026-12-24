## 第五章：春天的约定 {#chapter5}

### 老樱树 {#spring}

四月，老樱树又开花了。

你走进一年 C 班的教室，靠窗的前排座位空着。新来的转学生坐在别处，桌上摆着陌生的笔袋。

窗外风一吹，花瓣落了一地。

{{set :canTrue=(eval "hasPhoto && promised && wroteLetter && affection >= 6")}}
{{set :canGood=(eval "promised || wroteLetter || affection >= 4")}}

你摸了摸口袋，里面还留着那枚樱花书签。

{{#if hasPhoto}}
旧照片也还在书里夹着。照片背面，林雪母亲的字迹已经有些模糊：“愿我的孩子也能在这里，找到想找的人。”
{{/if}}

{{#if canTrue}}
你知道她提过的那座南方小城。你知道她现在应该正坐在哪所学校靠窗的位置。

{{#nav "ending-true"}}买一张去南方的车票{{/nav}}
{{/if}}

{{#if canGood}}
你也许还没准备好站到她面前，但至少有一句话，不该再拖下去了。

{{#nav "ending-good"}}把想说的话写成一封信寄出去{{/nav}}
{{/if}}

{{#nav "ending-bad"}}在老樱树下站到傍晚，然后转身离开{{/nav}}
