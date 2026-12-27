// "비교" 체크칸: 커밋·기록·레이블 어느 것이든 둘을 고르면 나란히 비교한다
import { refKey, togglePick, useCompareState, type CompareRef } from './store'

export default function ComparePick({ compareRef }: { compareRef: CompareRef }) {
  const { picks } = useCompareState()
  const index = picks.findIndex(p => refKey(p) === refKey(compareRef))
  return (
    <label
      className="paper-cmp-pick"
      title="두 개를 고르면 왼쪽(이전)·오른쪽(이후)으로 나란히 비교합니다"
      onClick={e => e.stopPropagation()}
    >
      <input
        type="checkbox"
        checked={index >= 0}
        onChange={() => togglePick(compareRef)}
      />
      <span>{index >= 0 ? `비교 ${index + 1}` : '비교'}</span>
    </label>
  )
}
