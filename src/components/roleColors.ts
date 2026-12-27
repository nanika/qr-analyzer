import type { ModuleRole } from '../core/types';

export const ROLE_COLORS: Record<ModuleRole, { bg: string; label: string }> = {
  finder: { bg: '#1e40af', label: 'Finder' },
  separator: { bg: '#94a3b8', label: 'Separator' },
  timing: { bg: '#0d9488', label: 'Timing' },
  alignment: { bg: '#4338ca', label: 'Alignment' },
  darkModule: { bg: '#312e81', label: 'Dark Module' },
  format: { bg: '#d97706', label: 'Format Info' },
  version: { bg: '#be185d', label: 'Version Info' },
  data: { bg: '#059669', label: 'Data' },
  ec: { bg: '#0284c7', label: 'EC (RS)' },
  remainder: { bg: '#64748b', label: 'Remainder' },
};
