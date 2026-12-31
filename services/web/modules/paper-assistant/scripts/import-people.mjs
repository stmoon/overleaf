// 연구실 구성원을 paperPeople 모음에 넣거나 고친다 (노션 '학생 정보' DB 기준, notionId 로 맞춤).
// 사용: node import-people.mjs people.json [사진 폴더]
//   people.json: [{ notionId, name, nameEn, emails: [...], role, sort, photo: "파일 이름" }]
//   사진은 미리 작게(가로세로 200px 안팎) 줄여 둔다. 전화번호·생년월일·학번은 넣지 않는다.
import fs from 'node:fs/promises'
import Path from 'node:path'
import { getCollectionInternal } from '../../../app/src/infrastructure/mongodb.mjs'

const [file, photoDir] = process.argv.slice(2)
if (!file) {
  console.error('사용: node import-people.mjs people.json [사진 폴더]')
  process.exit(1)
}
const list = JSON.parse(await fs.readFile(file, 'utf8'))
const col = await getCollectionInternal('paperPeople')
await col.createIndex({ notionId: 1 }, { unique: true })
let n = 0
let photos = 0
for (const p of list) {
  const set = {
    notionId: p.notionId,
    name: p.name,
    nameEn: p.nameEn || null,
    emails: (p.emails || []).filter(Boolean),
    role: p.role || null,
    sort: p.sort ?? null,
    updatedAt: new Date(),
  }
  if (p.photo && photoDir) {
    const buf = await fs.readFile(Path.join(photoDir, p.photo))
    const ext = Path.extname(p.photo).toLowerCase()
    set.photo = buf
    set.photoType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    set.hasPhoto = true
    set.photoVersion = Date.now()
    photos++
  }
  await col.updateOne({ notionId: p.notionId }, { $set: set }, { upsert: true })
  n++
}
console.log(`구성원 ${n}명 (사진 ${photos}장) 반영`)
process.exit(0)
