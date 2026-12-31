// paper-assistant: 소유자(사진+이름)와 참여자(겹친 얼굴 사진) 칸
import { Project } from '../../../../../../../types/project/dashboard/api'
import { type PaperPerson, usePaperPeople } from '../../../util/paper-people'

const COLORS = ['#7c3aed', '#0891b2', '#16a34a', '#ea580c', '#db2777', '#2563eb', '#ca8a04']
const colorOf = (s: string) => COLORS[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length]

/** 얼굴 사진 (없으면 이름 첫 글자 동그라미) */
export function PaperAvatar({ person, size = 28 }: { person: PaperPerson; size?: number }) {
  const title = [person.name, person.role].filter(Boolean).join(' · ')
  return person.photo ? (
    <img
      className="paper-avatar"
      src={person.photo}
      alt={person.name}
      title={title}
      style={{ width: size, height: size }}
      loading="lazy"
    />
  ) : (
    <span
      className="paper-avatar paper-avatar-initial"
      title={title}
      style={{ width: size, height: size, fontSize: size * 0.45, background: colorOf(person.name) }}
    >
      {[...person.name][0]}
    </span>
  )
}

export function PaperOwnerCell({ project, fallback }: { project: Project; fallback: React.ReactNode }) {
  const data = usePaperPeople()
  const info = data?.projects[project.id]
  const person = info?.owner ? data?.people[info.owner] : undefined
  if (!person) return <>{fallback}</>
  return (
    <span className="paper-owner">
      <PaperAvatar person={person} />
      <span className="paper-owner-text">
        <span className="paper-owner-name" translate="no">
          {person.name}
        </span>
        {person.role && <span className="paper-owner-role">{person.role}</span>}
      </span>
    </span>
  )
}

const MAX = 6

export function PaperMembersCell({ project }: { project: Project }) {
  const data = usePaperPeople()
  const info = data?.projects[project.id]
  const members = (info?.members || []).map(id => data?.people[id]).filter((p): p is PaperPerson => !!p)
  if (!members.length) return <span className="paper-members-none">—</span>
  const rest = members.length - MAX
  return (
    <span
      className="paper-members"
      title={members.map(m => [m.name, m.role].filter(Boolean).join(' · ')).join('\n')}
    >
      {members.slice(0, MAX).map(m => (
        <PaperAvatar key={m.email} person={m} />
      ))}
      {rest > 0 && <span className="paper-avatar paper-avatar-more">+{rest}</span>}
    </span>
  )
}
