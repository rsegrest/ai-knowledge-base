import { X509Certificate } from 'node:crypto'
import type { Certificate } from 'electron'
import type { CertificateOption } from '@shared/types'

/** Extended key usage OIDs that tell smartcard certificates apart (authentication vs. signing vs. encryption). */
const EKU_NAMES: Record<string, string> = {
  '1.3.6.1.5.5.7.3.2': 'Client authentication',
  '1.3.6.1.4.1.311.20.2.2': 'Smartcard logon',
  '1.3.6.1.5.2.3.4': 'PKINIT client authentication',
  '1.3.6.1.5.5.7.3.4': 'Email protection (signing/encryption)',
  '1.3.6.1.4.1.311.10.3.12': 'Document signing',
  '1.3.6.1.5.5.7.3.3': 'Code signing',
  '2.16.840.1.101.3.6.8': 'PIV card authentication'
}

export function keyUsageOf(pem: string): string[] {
  try {
    const cert = new X509Certificate(pem) as X509Certificate & { extKeyUsage?: string[] }
    const eku = cert.extKeyUsage ?? cert.keyUsage ?? []
    return eku.map((oid) => EKU_NAMES[oid] ?? oid)
  } catch {
    return []
  }
}

export function describeCertificate(c: Certificate): CertificateOption {
  return {
    fingerprint: c.fingerprint,
    subject: c.subjectName || c.subject?.commonName || 'Unknown',
    issuer: c.issuerName || c.issuer?.commonName || 'Unknown',
    validTo: new Date(c.validExpiry * 1000).toISOString().slice(0, 10),
    keyUsage: keyUsageOf(c.data)
  }
}

/** Authentication certificates first, so the likely choice is on top. */
export function rankCertificates(list: CertificateOption[]): CertificateOption[] {
  const score = (c: CertificateOption): number =>
    c.keyUsage.some((u) => /authentication|logon/i.test(u)) ? 0 : c.keyUsage.length === 0 ? 1 : 2
  return [...list].sort((a, b) => score(a) - score(b))
}
