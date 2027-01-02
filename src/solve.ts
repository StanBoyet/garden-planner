import { type Group, type GroupResult, cutGroups } from './cuts.ts'
import type { Plan } from './model.ts'

interface Job { key: string; worker: Worker; done: Promise<GroupResult[]>; results: GroupResult[] | null }
let job: Job | null = null

/** Works out the cuts away from the page. The same plan always gets the same answer, however often it is asked for. */
export function solvePlan(plan: Plan): Job {
  const groups: Group[] = cutGroups(plan)
  const key = JSON.stringify(groups)
  if (job?.key === key) return job
  // A newer plan makes the running calculation pointless.
  job?.worker.terminate()
  const worker = new Worker(new URL('./cuts.worker.ts', import.meta.url), { type: 'module' })
  const mine: Job = {
    key, worker, results: null,
    done: new Promise((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<GroupResult[]>) => { mine.results = e.data; worker.terminate(); resolve(e.data) }
      worker.onerror = (e) => { if (job === mine) job = null; reject(new Error(e.message)) }
    }),
  }
  job = mine
  worker.postMessage(groups)
  return mine
}
