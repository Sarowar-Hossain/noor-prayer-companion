import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const configPath = new URL('../src-tauri/tauri.conf.json', import.meta.url)
const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
  version: string
  app: { security: { csp: string }; windows: { label: string; resizable?: boolean; minWidth?: number; minHeight?: number }[] }
  bundle: {
    active: boolean
    targets: string[]
    resources: Record<string, string>
    useLocalToolsDir: boolean
    windows: { nsis: { installMode: string; languages: string[]; installerHooks: string } }
  }
}

describe('Windows release configuration', () => {
  it('lets the dashboard load Google profile pictures and no other remote image', () => {
    const imgSrc = config.app.security.csp.split(';').map(part => part.trim()).find(part => part.startsWith('img-src'))
    expect(imgSrc).toBe("img-src 'self' https://*.googleusercontent.com")
  })

  it('uses a current-user NSIS installer with local tool caching', () => {
    expect(config.bundle.active).toBe(true)
    expect(config.bundle.targets).toEqual(['nsis'])
    expect(config.bundle.useLocalToolsDir).toBe(true)
    expect(config.bundle.windows.nsis).toMatchObject({
      installMode: 'currentUser',
      languages: ['English'],
      installerHooks: './windows/hooks.nsh',
    })
  })

  it('bundles audio provenance and removes only Noor startup registration on uninstall', () => {
    const licenseSource = Object.keys(config.bundle.resources).find(path => path.endsWith('LICENSE-adhan.txt'))
    expect(licenseSource).toBeDefined()
    expect(readFileSync(new URL(`../src-tauri/${licenseSource}`, import.meta.url), 'utf8')).toContain('CC0 1.0 Universal')
    const hooks = readFileSync(new URL('../src-tauri/windows/hooks.nsh', import.meta.url), 'utf8')
    expect(hooks).toContain('NSIS_HOOK_PREUNINSTALL')
    expect(hooks).toContain('DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "Noor"')
    expect(hooks).not.toMatch(/settings-v1|prayer-events-v1|RMDir.*APPDATA/i)
  })

  it('keeps package, application, and diagnostics versions aligned', () => {
    const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    expect(packageJson.version).toBe(config.version)
  })

  it('keeps the widget resizable through the compact and horizontal minimums', () => {
    const widget = config.app.windows.find(window => window.label === 'widget')
    expect(widget).toMatchObject({ resizable: true, minWidth: 300, minHeight: 260 })
  })
})
