import { type Group, solveGroup } from './cuts.ts'

addEventListener('message', (event: MessageEvent<Group[]>) => {
  postMessage(event.data.map((group) => solveGroup(group)))
})
