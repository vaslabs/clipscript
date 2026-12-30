/**
 * Chrome as people have it, with its own way of putting downloads into a folder. Playwright
 * replaces that one, and then a download would overwrite a file with the same name.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from '@playwright/test'

const CHROME = '/opt/google/chrome/chrome'

export async function ownChrome(folder: string, downloads: string, use: (page: Page) => Promise<void>) {
  const profile = join(folder, 'profile')
  mkdirSync(join(profile, 'Default'), { recursive: true })
  writeFileSync(join(profile, 'Default/Preferences'), JSON.stringify({
    download: { default_directory: downloads, prompt_for_download: false } }))
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const ended = new Promise((resolve) => { chrome.on('exit', resolve) })
  try {
    const address = await new Promise<string>((resolve, reject) => {
      let said = ''
      chrome.stderr.on('data', (data) => {
        said += data
        const [found] = /ws:\/\/\S+/.exec(said) ?? []
        if (found) resolve(found)
      })
      chrome.on('exit', () => reject(new Error(said)))
    })
    const browser = await chromium.connectOverCDP(address)
    const page = await browser.contexts()[0]!.newPage()
    const session = await browser.newBrowserCDPSession()
    await session.send('Browser.setDownloadBehavior', { behavior: 'default' })
    await use(page)
    await browser.close()
  } finally {
    chrome.kill()
    await ended
  }
}
