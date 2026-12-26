import type { StreamingToolCall } from './chatRequest'
import type { CompanionServices } from './companionServices'
import { toolsByName } from '../tools/registry.ts'
import { records } from './companion/records.ts'
import { health } from './companion/health.ts'
import { writing } from './companion/writing.ts'
import { social } from './companion/social.ts'
import { memory } from './companion/memory.ts'

const handlers = { records, health, writing, social, memory }

export async function executeCompanionTool(
  tc: StreamingToolCall,
  services: CompanionServices,
): Promise<string | undefined> {
  const key = toolsByName.get(tc.function.name)?.handler
  if (key) return handlers[key](tc, services)
}
