export const meta = {
  name: 'land',
  description: 'Lands the bundles of a migration the developer started on the board, each proven by a second agent and shipped as its own pull request',
  whenToUse: 'Only /forge:bump starts it, once the developer pressed Start on the migration board.',
  phases: [
    { title: 'Land', detail: 'one agent a bundle, in a worktree of its own' },
    { title: 'Prove', detail: 'another agent runs the checks Velta wrote for each item' },
    { title: 'Ship', detail: 'the pull request, its checks and its review' },
  ],
}

// The engine's `next` counts the same way. A bundle that waits for a person leaves its place to the next one.
const AT_ONCE = 3
const FIXES = 2
const SHIPS = 6

const given = typeof args === 'string' ? JSON.parse(args) : args
if (!given || !given.engine || !given.guide || !given.root || !Array.isArray(given.bundles)) {
  return { error: 'Nothing to land was named. Run /forge:bump in your copy of the template, which starts this itself.' }
}

function ask(part, bundle, states, more) {
  const prompt = [
    `Read ${given.guide}. Do its part "${part}" for bundle ${bundle.id}, "${bundle.title}", of the migration that runs in ${given.root}.`,
    `The engine's command is: ${given.engine} <command>`,
    more,
    'Answer with the state you reached. why says in one or two plain sentences what the developer has to know, and is empty when there is nothing.',
  ]
  const schema = {
    type: 'object',
    properties: { state: { type: 'string', enum: states }, why: { type: 'string' } },
    required: ['state', 'why'],
  }
  return agent(prompt.filter(Boolean).join('\n\n'), { label: `${bundle.id} ${part.toLowerCase()}`, phase: part, schema })
}

async function prove(bundle) {
  for (let round = 0; ; round++) {
    const last = round === FIXES
    const proof = await ask('Prove', bundle, ['passed', 'failed'], last && 'This is the last round. When a check fails, also run the engine\'s `fail`.')
    if (!proof || proof.state === 'passed' || last) return proof
    const fixed = await ask('Land', bundle, ['landed', 'failed'], `The bundle has landed, and its checks failed: ${proof.why} Put the cause right, run \`check\` and commit.`)
    if (!fixed || fixed.state === 'failed') return fixed
  }
}

async function carry(bundle) {
  const notes = []
  const end = (state, why) => ({ id: bundle.id, title: bundle.title, state, why: [...notes, why].filter(Boolean).join(' ') })
  const stopped = () => end('stopped', 'An agent ended without an answer.')
  if (['queued', 'building'].includes(bundle.stage)) {
    const landed = await ask('Land', bundle, ['landed', 'opened', 'failed'], 'The state is `opened` when the bundle already has a pull request.')
    if (!landed) return stopped()
    if (landed.state === 'failed') return end('failed', landed.why)
    notes.push(landed.why)
    if (landed.state === 'landed') {
      const proof = await prove(bundle)
      if (!proof) return stopped()
      if (proof.state === 'failed') return end('failed', proof.why)
    }
  }
  for (let round = 0; round < SHIPS; round++) {
    const more = [
      round > 0 && 'Its checks passed again. Put the text Prove wrote on the pull request, then go on from `ready`.',
      round === SHIPS - 1 && 'This is the last round. When its checks have to run again, run the engine\'s `fail` and answer `failed`.',
    ]
    const shipped = await ask('Ship', bundle, ['merged', 'person', 'prove', 'closed', 'failed'], more.filter(Boolean).join(' '))
    if (!shipped) return stopped()
    if (shipped.state !== 'prove') return end(shipped.state, shipped.why)
    const proof = await prove(bundle)
    if (!proof) return stopped()
    if (proof.state === 'failed') return end('failed', proof.why)
  }
  return end('stopped', 'Its checks had to run again too many times.')
}

const open = new Set(given.bundles.map((bundle) => bundle.id))
const idle = given.bundles.filter((bundle) => !['waiting', 'failed'].includes(bundle.stage))
idle.sort((a, b) => (a.stage === 'queued') - (b.stage === 'queued'))
const running = new Map()
const ended = []
for (;;) {
  for (const bundle of [...idle]) {
    if (running.size === AT_ONCE) break
    if (bundle.needs.some((need) => open.has(need))) continue
    idle.splice(idle.indexOf(bundle), 1)
    running.set(bundle.id, carry(bundle))
  }
  if (!running.size) break
  const result = await Promise.race(running.values())
  running.delete(result.id)
  ended.push(result)
  if (result.state === 'merged') open.delete(result.id)
  log(`${result.title}: ${result.state}${result.why ? `. ${result.why}` : ''}`)
}
return { ended, not_started: idle.map(({ id, title }) => ({ id, title })) }
