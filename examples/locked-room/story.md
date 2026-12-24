---
title: 雾隐庄谜案
author: MdStory
scope:
  name: 沈先生
  clues: []
  checkedDoor: false
  checkedWindow: false
  checkedDesk: false
  askedZhao: false
  askedWife: false
  askedButler: false
  accused: ""
---

# 雾隐庄谜案 {#story-root}

<style>
  .lr-clue { color: #9a6b12; font-style: italic; }
  .lr-note { color: #6b7280; font-size: 0.92em; }
</style>

<script>
export default {
  helpers: {
    hasClue({ args: [clue] }) {
      return this.clues.includes(clue);
    },
    clueList() {
      return this.clues.length ? this.clues.join("、") : "（尚未记录）";
    },
  },
};
</script>

_民国十六年，深秋。你收到一封没有落款的信，请你去青城山北麓的雾隐庄一叙。_

_信末只有一句：“若有不测，望先生代为主持公道。”_

!include("./chapter1.md")
!include("./chapter2.md")
!include("./chapter3.md")
!include("./chapter4.md")
!include("./endings/true.md")
!include("./endings/good.md")
!include("./endings/bad.md")
