import PaperAssistantRouter from './app/src/PaperAssistantRouter.mjs'
import { registeredContacts } from './app/src/RegisteredContacts.mjs'

/**
 * 마크다운 논문 작성 지원 모듈
 * - AI(Claude·ChatGPT) 질문·문단 수정·단어 뜻  → ai-gateway 서비스로 중계
 * - Git 방식 버전 관리(커밋·브랜치·차이·latexdiff) → git-service 로 중계
 * - 저널 양식 마크다운 프로젝트 생성
 *
 * @import { WebModule } from "../../types/web-module"
 */

/** @type {WebModule} */
const PaperAssistantModule = {
  router: PaperAssistantRouter,
  hooks: {
    promises: {
      // 공유 창 사람 고르기: 이 서버에 등록된 사용자 전원
      getContacts: registeredContacts,
    },
  },
}

export default PaperAssistantModule
