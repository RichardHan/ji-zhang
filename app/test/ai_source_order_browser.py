"""Exercise the real Settings and auto-routing against a synthetic ledger."""
import os
import sys
from playwright.sync_api import expect, sync_playwright
from model_comparison_browser import LOCAL_MODULE
from voice_source_browser import AUTH_MODULE


def scenario(browser, url):
    page = browser.new_page(viewport={"width": 393, "height": 852}, is_mobile=True)
    sheets, cloud = [], []
    page.route("**/src/google/auth.ts*", lambda r: r.fulfill(content_type="text/javascript", body=AUTH_MODULE))
    page.route("**/src/ai/local-plugin.ts*", lambda r: r.fulfill(content_type="text/javascript", body=LOCAL_MODULE))
    page.route("https://sheets.googleapis.com/**", lambda r: (
        sheets.append(r.request.method), r.fulfill(json={"values": []})))
    page.route("https://openrouter.ai/**", lambda r: (cloud.append(r.request.url), r.abort()))
    page.add_init_script("""
        window.localCalls = []
        localStorage.setItem('CapacitorStorage.spreadsheet_id','fixture')
        localStorage.setItem('CapacitorStorage.google_email','test@example.test')
    """)
    page.goto(url + "/#/settings")
    page.get_by_role("button", name="將Gemini Nano往上移").click()
    page.get_by_role("button", name="儲存順序").click()
    expect(page.get_by_role("status").get_by_text("已儲存來源順序。")).to_be_visible()
    page.reload()
    order = page.locator("[aria-label='自動模式來源順序'] li")
    expect(order.nth(0)).to_contain_text("Gemini Nano")
    page.get_by_role("link", name="記一筆").click()
    page.get_by_role("textbox", name="用 AI 記帳（TWD）").fill("午餐 120")
    page.get_by_role("button", name="解析並預覽").click()
    expect(page.get_by_text("gemini-nano", exact=False)).to_be_visible()
    assert [c["runtime"] for c in page.evaluate("window.localCalls")] == ["nano"]
    assert not any(method != "GET" for method in sheets)
    assert all("/chat/completions" not in url for url in cloud)
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=os.environ.get("CHROMIUM_EXECUTABLE"), args=["--no-sandbox"])
    scenario(browser, sys.argv[1])
    browser.close()
