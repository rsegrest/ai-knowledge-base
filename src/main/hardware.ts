import { execFile } from 'node:child_process'
import { cpus, totalmem } from 'node:os'
import type { HardwareProfile } from '@shared/types'

type Gpu = HardwareProfile['gpus'][number]

function run(cmd: string, args: string[], timeoutMs = 5000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout)))
  })
}

/** NVIDIA cards report exact VRAM through nvidia-smi when the driver is installed (also inside WSL2). */
export function parseNvidiaSmi(out: string): Gpu[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.split(',').map((s) => s.trim()))
    .filter((p) => p.length >= 2 && p[0] && Number.isFinite(Number(p[1])))
    .map(([name, mib]) => ({ vendor: 'NVIDIA', name, vramGb: Math.round(Number(mib) / 1024) }))
}

async function otherGpus(): Promise<Gpu[]> {
  try {
    const si = await import('systeminformation')
    const g = await si.graphics()
    return g.controllers
      .filter((c) => !/nvidia/i.test(c.vendor ?? ''))
      .map((c) => {
        // Integrated graphics report shared memory; it doesn't count as dedicated VRAM.
        const dedicated = c.vramDynamic ? null : c.vram ? Math.round(c.vram / 1024) : null
        return { vendor: c.vendor || 'Unknown', name: c.model || 'GPU', vramGb: dedicated }
      })
  } catch {
    return []
  }
}

/** Measures this computer without sending anything anywhere. */
export async function detectHardware(): Promise<Omit<HardwareProfile, 'profileId' | 'usableGb' | 'detail'>> {
  const platform = process.platform
  const arch = process.arch
  const appleSilicon = platform === 'darwin' && (arch === 'arm64' || /apple/i.test(cpus()[0]?.model ?? ''))
  const ramGb = Math.round(totalmem() / 1024 ** 3)
  const nvidia = parseNvidiaSmi(await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']))
  const gpus = appleSilicon ? [] : [...nvidia, ...(await otherGpus())]
  return { platform, arch, ramGb, gpus, appleSilicon }
}
