"""確認這裡的提示詞與 App 原始碼一致；App 改了提示詞，這個測試會提醒同步。"""
import re
import unittest
from pathlib import Path

from orbench import prompts

APP = Path(__file__).resolve().parents[3] / "app" / "src"


def from_app(fn_name, today):
    src = (APP / "ai" / "parse.ts").read_text(encoding="utf-8")
    consts = (APP / "constants.ts").read_text(encoding="utf-8")
    body = re.search(fn_name + r"\(today: string\): string \{\s*return `([\s\S]*?)`\s*\}", src).group(1)

    def cat_list(name):
        block = re.search(name + r" = \[([\s\S]*?)\] as const", consts).group(1)
        return re.findall(r"'([^']+)'", block)

    body = body.replace("${today}", today)
    body = body.replace("${EXPENSE_CATEGORIES.join('、')}", "、".join(cat_list("EXPENSE_CATEGORIES")))
    body = body.replace("${INCOME_CATEGORIES.join('、')}", "、".join(cat_list("INCOME_CATEGORIES")))
    return body


@unittest.skipUnless((APP / "ai" / "parse.ts").exists(), "不在拾帳 repo 裡")
class PromptSyncTest(unittest.TestCase):
    def test_text_prompt(self):
        self.assertEqual(prompts.text_system_prompt("2026-12-13"), from_app("textSystemPrompt", "2026-12-13"))

    def test_vision_prompt(self):
        self.assertEqual(prompts.vision_system_prompt("2026-12-13"), from_app("visionSystemPrompt", "2026-12-13"))


if __name__ == "__main__":
    unittest.main()
