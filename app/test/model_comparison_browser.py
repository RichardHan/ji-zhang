"""Run against the app dev server with Python Playwright and Chrome."""
import base64
import json
import sys
from os import environ

from playwright.sync_api import expect, sync_playwright
from voice_source_browser import AUTH_MODULE

LOCAL_MODULE = """
async function parse(options) {
  window.localCalls.push(options)
  if (window.failQwen && options.modelId.startsWith('qwen')) throw Error('模擬失敗')
  return {text: '{"transactions":[{"amount":120}]}', modelUsed:options.runtime === 'nano' ? 'gemini-nano' : options.modelId + ' (GPU)'}
}
export const LocalAi = {
  addListener: async () => ({remove: async () => {}}),
  getStatus: async () => ({available:true,nanoStatus:window.nanoUnavailable ? 'unavailable' : 'available'}),
  parseText:parse, parseImage:parse
}
"""


def scenario(browser, url):
    page = browser.new_page(viewport={"width": 393, "height": 852}, is_mobile=True)
    calls, sheets = [], []
    page.route("**/src/google/auth.ts*", lambda r: r.fulfill(content_type="text/javascript", body=AUTH_MODULE))
    page.route("**/src/ai/local-plugin.ts*", lambda r: r.fulfill(content_type="text/javascript", body=LOCAL_MODULE))
    page.route("**/src/speech.ts*", lambda r: r.fulfill(content_type="text/javascript", body="""
        export const canUseBookkeepingSpeech = true
        export const bookkeepingSpeech = {
            recognize: async (options) => {
                window.speechCalls.push(options)
                return {text: '車票 350'}
            }
        }
    """))
    page.route("https://sheets.googleapis.com/**", lambda r: (sheets.append(r.request.method), r.fulfill(json={"values": []})))
    models = [{"id": name, "pricing": {"prompt": price, "completion": price},
               "architecture": {"input_modalities": ["text", "image"]}}
              for name, price in [("test/free:free", "0"), ("test/custom", "1")]]
    page.route("**/api/v1/models", lambda r: r.fulfill(json={"data": models}))

    def complete(route):
        request = route.request.post_data_json
        calls.append(request)
        route.fulfill(json={"model": request["model"] + "-resolved", "choices": [
            {"message": {"content": json.dumps({"transactions": [{"amount": 120}]})}}]})

    page.route("**/api/v1/chat/completions", complete)
    page.add_init_script("""
        window.localCalls = []
        window.speechCalls = []
        for(const [k,v] of Object.entries({spreadsheet_id:'fixture',google_email:'test@example.test',
          openrouter_api_key:'fixture'})) localStorage.setItem('CapacitorStorage.'+k,v)
    """)
    page.goto(url + "/#/settings")
    panel = page.locator("section").filter(has=page.get_by_role("heading", name="比較記帳模型")).last
    panel.get_by_label("比較用文字").fill("午餐 120")
    panel.get_by_role("button", name="開始比較").click()
    expect(panel.get_by_text("回應模型 test/free:free-resolved")).to_be_visible()
    assert [c["prompt"] for c in page.evaluate("window.localCalls")] == ["午餐 120"] * 3
    assert calls[0]["messages"][-1]["content"] == "午餐 120"
    expect(panel.get_by_text("回應模型 gemini-nano")).to_be_visible()
    panel.get_by_role("button", name="選用Gemini Nano").click()
    page.get_by_role("button", name="儲存 AI 設定").click()
    page.wait_for_function("localStorage.getItem('CapacitorStorage.ai_provider') === 'nano'")
    page.reload()
    page.get_by_role("link", name="記一筆").click()
    page.get_by_role("textbox", name="用 AI 記帳（TWD）").fill("午餐 120")
    page.get_by_role("button", name="解析並預覽").click()
    expect(page.get_by_text("模型：本機 Gemini Nano · gemini-nano")).to_be_visible()
    assert [c["runtime"] for c in page.evaluate("window.localCalls")] == ["nano"]
    page.goto(url + "/#/settings")
    panel.get_by_label("測試資料").select_option("vision")
    upload = page.evaluate("""() => {
        const canvas = document.createElement('canvas')
        canvas.width = 1800
        canvas.height = 900
        canvas.getContext('2d').fillText('Mock receipt', 40, 40)
        return canvas.toDataURL().split(',')[1]
    }""")
    panel.locator('input[type=file]').set_input_files(
        {"name": "fixture.png", "mimeType": "image/png", "buffer": base64.b64decode(upload)}
    )
    panel.get_by_role("checkbox").check()
    panel.locator(".picker-toggle").click()
    panel.locator(".model-item").filter(has_text="test/custom").click()
    page.evaluate("window.failQwen = true")
    panel.get_by_role("button", name="開始比較").click()
    expect(panel.get_by_text("回應模型 test/custom-resolved")).to_be_visible()
    expect(panel.get_by_text("模擬失敗")).to_be_visible()
    assert [c["runtime"] for c in page.evaluate("window.localCalls.slice(1)")] == ["litert", "nano", "litert"]
    image = calls[1]["messages"][-1]["content"][1]["image_url"]["url"]
    assert image.startswith("data:image/jpeg;base64,")
    assert calls[2]["messages"][-1]["content"][1]["image_url"]["url"] == image
    assert all(c["imageBase64"] == image.split(",")[1] for c in page.evaluate("window.localCalls.slice(1)"))
    assert [c["model"] for c in calls] == ["test/free:free", "test/free:free", "test/custom"]
    panel.get_by_role("button", name="選用test/custom").click()
    page.get_by_role("button", name="儲存 AI 設定").click()
    page.wait_for_function("localStorage.getItem('CapacitorStorage.openrouter_vision_model') === 'test/custom'")
    page.evaluate("window.nanoUnavailable = true")
    panel.get_by_role("button", name="開始比較").click()
    expect(panel.get_by_text("裝置上的 Gemini Nano 尚未就緒", exact=False)).to_be_visible()
    expect(panel.get_by_text("回應模型 test/custom-resolved")).to_be_visible()
    assert set(sheets) <= {"GET"}
    panel.get_by_label("測試資料").select_option("voice")
    expect(panel.get_by_text("各模型分析同一份逐字稿", exact=False)).to_be_visible()
    expect(panel.get_by_role("button", name="開始比較")).to_be_disabled()
    panel.get_by_role("checkbox").uncheck()
    panel.get_by_role("button", name="使用語音輸入").click()
    transcript = panel.get_by_label("比較用逐字稿")
    expect(transcript).to_have_value("車票 350")
    transcript.fill("車票 390 現金")
    page.evaluate("window.nanoUnavailable = false; window.failQwen = false; window.localCalls = []")
    panel.get_by_role("button", name="開始比較").click()
    expect(panel.get_by_text("回應模型 test/free:free-resolved")).to_be_visible()
    assert page.evaluate("window.speechCalls") == [{}]
    assert [c["prompt"] for c in page.evaluate("window.localCalls")] == ["車票 390 現金"] * 3
    assert calls[-1]["messages"][-1]["content"] == "車票 390 現金"
    assert set(sheets) <= {"GET"}
    print("PASS text, identical resized image, edited voice transcript, failed local model, custom selection and save")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chromium = environ.get("CHROMIUM_EXECUTABLE")
        browser = (playwright.chromium.launch(executable_path=chromium) if chromium
                   else playwright.chromium.launch(channel="chrome"))
        scenario(browser, sys.argv[1])
        browser.close()
