# -*- coding: utf-8 -*-
"""REBYPRODUCT(리바이프로덕트) 재고관리 DB — SQLite 스키마 및 연결.

설계 원칙:
- 자체 DB가 데이터 원본 (엑셀은 최초 1회 임포트 + 이후 내보내기 전용)
- 트랜잭션 원장: 일일 기록(생산/출고/자재/인원)이 쌓이면 재고·수불부·집계는 전부 파생 계산
- 기준정보(제품/자재/거래처/인원/라인/배합비)는 마스터, 일일 기록은 마스터 id 참조
"""
import os
import sys
import shutil
import sqlite3
from pathlib import Path

# exe(PyInstaller)로 실행되면 DB는 exe 옆에, 소스 실행이면 프로젝트 루트에
if getattr(sys, "frozen", False):
    BASE = Path(sys.executable).resolve().parent
else:
    BASE = Path(__file__).resolve().parent.parent
# DB 파일 이름 (v1.110.0~): rebyproduct.db / rebyproduct_chat.db  — 예전 이름(martin_*.db)은 처음 실행 때 자동 이전
DB_NAME, CHAT_DB_NAME = "rebyproduct.db", "rebyproduct_chat.db"
_LEGACY_DB = {DB_NAME: "martin_stock.db", CHAT_DB_NAME: "martin_chat.db"}


def _migrate_legacy_db(new_name):
    """옛 이름 DB가 있고 새 이름이 없으면: WAL 반영(체크포인트) → 원본 백업 복사 → 이름 변경(-wal/-shm 함께).
    이름 변경에 실패하면(다른 프로그램이 파일을 쥐고 있는 등) 옛 파일을 그대로 쓴다 — 빈 DB가 생겨 데이터가 사라진 것처럼 보이는 일 방지.
    반환: 실제로 쓸 경로."""
    new_p, old_p = BASE / new_name, BASE / _LEGACY_DB[new_name]
    if new_p.exists() or not old_p.exists():
        return new_p
    try:
        c = sqlite3.connect(str(old_p))
        try:
            c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        finally:
            c.close()
    except sqlite3.Error:
        pass
    try:
        bak = BASE / (old_p.name + ".이름변경전백업")
        if not bak.exists():
            shutil.copy2(str(old_p), str(bak))
        os.replace(str(old_p), str(new_p))
        for suf in ("-wal", "-shm"):
            o = BASE / (old_p.name + suf)
            if o.exists():
                try:
                    os.replace(str(o), str(BASE / (new_p.name + suf)))
                except OSError:
                    pass
        return new_p
    except OSError:
        return old_p


DB_PATH = _migrate_legacy_db(DB_NAME)
# 사내 채팅은 별도 DB — 업무 데이터(재고·생산)와 분리해 백업·삭제·보관 주기를 따로 관리
CHAT_DB_PATH = _migrate_legacy_db(CHAT_DB_NAME)

SCHEMA = """
PRAGMA journal_mode=WAL;

-- ── 기준정보 ──────────────────────────────
CREATE TABLE IF NOT EXISTS product (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  category TEXT DEFAULT '',            -- 빵류/냉동생지/기타가공품 …
  spec TEXT DEFAULT '',                -- 60g/EA 등
  pack_sizes TEXT DEFAULT '',          -- '135,30' (개입수, 완제품수불부 유래)
  line_id INTEGER,
  unit_price REAL DEFAULT 0,
  shelf_days INTEGER DEFAULT 0,        -- 소비일
  safety_stock REAL DEFAULT 0,
  batch_yield REAL DEFAULT 0,          -- 1배합(도우)당 생산수량(개) — 반죽량.xlsx
  image TEXT DEFAULT '',               -- 제품 이미지 파일명 (exe 옆 Image/ 폴더)
  status TEXT DEFAULT '판매중',         -- 판매중/단종
  note TEXT DEFAULT '',
  sort INTEGER DEFAULT 0,
  is_semi INTEGER DEFAULT 0             -- 1 = 반제품(중간재) — 완제품 목록/출고엔 안 뜨고 배합비에서 자체 레시피를 가짐
);

CREATE TABLE IF NOT EXISTS material (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                  -- 'raw'(원재료) / 'sub'(부재료)
  name TEXT NOT NULL,
  spec TEXT DEFAULT '',
  unit TEXT DEFAULT 'kg',
  pack_count REAL DEFAULT 0,           -- 개입수 (개수 단위 자재: 소모 = 생산수량 ÷ 개입수, 예: 16개입 트레이=16)
  pack_set TEXT DEFAULT '',            -- (구) 단일 세트명 — 다대다 전환으로 pack_set_member가 정본, 표시 호환용으로만 유지
  unit_price REAL DEFAULT 0,
  partner_id INTEGER,                  -- 공급처
  safety_stock REAL DEFAULT 0,
  prod_mult REAL,                      -- 부재료: 단위당 수량 (롤당 500매)
  prod_per REAL,                       -- 부재료: 1회 생산 소요량
  shelf_days INTEGER DEFAULT 0,        -- 소비기한 보관일수 (입고일/제조일 + 이 일수 = 소비기한 · 수불부 소비기한 자동 표시)
  status TEXT DEFAULT '사용중',
  note TEXT DEFAULT '',
  sort INTEGER DEFAULT 0,
  UNIQUE(kind, name)
);

CREATE TABLE IF NOT EXISTS partner (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  type TEXT DEFAULT '판매처',           -- 판매처/자재 공급처
  phone TEXT DEFAULT '',
  contact TEXT DEFAULT '',
  note TEXT DEFAULT '',
  status TEXT DEFAULT '활성',           -- 활성/중지
  biz_no TEXT DEFAULT '',              -- 사업자등록번호 (ERP 가져오기 매칭 키)
  ceo TEXT DEFAULT '',                 -- 대표자명
  mobile TEXT DEFAULT '',              -- 모바일
  email TEXT DEFAULT ''                -- 이메일 (발주서 메일 발송)
);

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT DEFAULT '정직원',           -- 정직원/용역
  position TEXT DEFAULT '',            -- 직책 (사장/부장/과장/… — 직접 입력 또는 기존값 선택)
  process TEXT DEFAULT '',
  wage REAL DEFAULT 0,                 -- 시급
  join_date TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  status TEXT DEFAULT '재직',           -- 재직/계약중/퇴사
  note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS line (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,               -- 동명 라인 허용 (공정으로 구분, 표시 시 번호 부여)
  process TEXT DEFAULT '',
  std_hours REAL DEFAULT 8,            -- 정상가동시간(h/일)
  parent_id INTEGER,                   -- 소속(대표) 라인 — 지정 시 이 행은 그 물리 라인의 한 공정 (집계는 대표 기준)
  note TEXT DEFAULT '',
  status TEXT DEFAULT '가동'
);

-- 배합비(BOM): 제품 1개당 자재 소요량 (적용 시작일로 버전 관리)
CREATE TABLE IF NOT EXISTS bom (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES product(id),
  material_id INTEGER NOT NULL REFERENCES material(id),
  qty_per_unit REAL NOT NULL,
  unit TEXT DEFAULT 'g',
  block TEXT DEFAULT '',               -- 반죽/토핑 (수율이 다른 배합 블록 — 엑셀 원본 구조)
  batch_qty REAL DEFAULT 0,            -- 그 블록 1배합당 소요량 g (엑셀 원본 수치 그대로)
  block_yield REAL DEFAULT 0,          -- 그 블록 1배합당 생산수량 (개)
  partner_id INTEGER,                  -- (구) 납품처 단일 지정 — partner_ids로 대체, 하위호환용
  partner_ids TEXT DEFAULT '',         -- 납품처 복수 지정 "1,3" (예: 이마트·급식용 BOX) — 계획 거래처 분배와 연동
  effective_from TEXT DEFAULT '',
  note TEXT DEFAULT ''
);

-- 생산 수량의 거래처별 분배 (생산 셀 분배 팝업 — 합계 = prod_qty. 납품처 부재료 계산 기준)
CREATE TABLE IF NOT EXISTS prod_split (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id),
  partner_id INTEGER,
  qty REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_prodsplit ON prod_split(date, product_id);

-- ── 일일 기록 ─────────────────────────────
-- 날짜별 헤더(특이사항·상태). 존재하면 '그날 기록 있음'
CREATE TABLE IF NOT EXISTS day_record (
  date TEXT PRIMARY KEY,               -- 'YYYY-MM-DD'
  memo TEXT DEFAULT '',
  status TEXT DEFAULT 'saved',         -- draft/saved
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 생산실적 (제품×일)
CREATE TABLE IF NOT EXISTS production (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id),
  line_id INTEGER,
  plan_qty REAL DEFAULT 0,
  prod_qty REAL DEFAULT 0,
  defect_qty REAL DEFAULT 0,
  batches REAL DEFAULT 0,              -- 배합 수 (계획 = 배합 × 제품 batch_yield)
  unit_price REAL DEFAULT 0,           -- 당시 단가 스냅샷
  note TEXT DEFAULT '',                -- 수불부 비고
  defect_reason TEXT DEFAULT '',       -- 불량 사유 (태움/모양불량/이물 등)
  UNIQUE(date, product_id)
);
CREATE INDEX IF NOT EXISTS idx_production_date ON production(date);

-- 완제품 출고 (제품×거래처×일)
CREATE TABLE IF NOT EXISTS shipment (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id),
  partner_id INTEGER,
  qty REAL NOT NULL DEFAULT 0,
  prod_date TEXT DEFAULT '',           -- 출고한 재고의 생산일자 (빈값 = FIFO 자동)
  expiry TEXT DEFAULT '',              -- 이 출고분의 소비기한 (납품 표기용 — 기본값=LOT 소비기한, 재고 계산엔 무관)
  lot_no INTEGER DEFAULT 0,            -- 같은 (생산일,소비기한) LOT이 여럿일 때 구분 번호 (0=단일)
  note TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shipment_date ON shipment(date);

-- 원부자재 일일 (입고/실재고 입력, 사용량 = 전일+입고-실재고)
CREATE TABLE IF NOT EXISTS material_daily (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  material_id INTEGER NOT NULL REFERENCES material(id),
  prev_qty REAL DEFAULT 0,
  in_qty REAL DEFAULT 0,
  real_qty REAL DEFAULT 0,
  used_qty REAL DEFAULT 0,
  order_date TEXT DEFAULT '',          -- 발주/입고예정 메모
  order_qty REAL DEFAULT 0,            -- 발주량 (부재료)
  src TEXT DEFAULT 'manual',           -- manual=실사 입력 / auto=제품별 사용 합계 자동 차감
  UNIQUE(date, material_id)
);
CREATE INDEX IF NOT EXISTS idx_matdaily_date ON material_daily(date);

-- 원부자재 입고 (실사와 분리 — 입고만 기록해도 재고에 반영, 유통기한 기록)
CREATE TABLE IF NOT EXISTS material_in (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  material_id INTEGER NOT NULL REFERENCES material(id),
  qty REAL NOT NULL DEFAULT 0,
  made_date TEXT DEFAULT '',           -- 제조일자
  expiry TEXT DEFAULT '',              -- 유통기한
  note TEXT DEFAULT '',
  partner TEXT DEFAULT '',             -- 공급 거래처 이름 (선택 — 미등록 거래처도 허용)
  price REAL DEFAULT 0                 -- 입고 단가 (선택 — 단가 추이·월간 리포트의 원천)
);
CREATE INDEX IF NOT EXISTS idx_matin_date ON material_in(date);

-- 자재 단가 변경 이력 — 관리자가 '적용 시작일'과 함께 단가를 바꾸면 한 줄씩 쌓인다.
--  원가·월간리포트는 그 날짜(from_date) 이후로 이 단가를 (실입고 단가와 함께) 날짜별로 반영한다.
CREATE TABLE IF NOT EXISTS material_price (
  id INTEGER PRIMARY KEY,
  material_id INTEGER NOT NULL REFERENCES material(id),
  from_date TEXT NOT NULL,             -- 적용 시작일 (YYYY-MM-DD)
  price REAL NOT NULL DEFAULT 0,
  note TEXT DEFAULT '',
  set_at TEXT DEFAULT ''               -- 기록 시각
);
CREATE INDEX IF NOT EXISTS idx_matprice ON material_price(material_id, from_date);

-- 입고 없이 보유한 재고(전일/초기재고)의 소비기한·제조일자 — 자재 이력에서 수동 입력 (수불부 표시용)
CREATE TABLE IF NOT EXISTS material_expiry (
  material_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  expiry TEXT DEFAULT '',
  made TEXT DEFAULT '',
  PRIMARY KEY(material_id, date)
);

-- 원부자재 유통기한 만료 폐기 — 확정 폐기 시 한 줄. 재고(material_daily)에서 그날 outflow로 차감된다.
--  자동(1차)은 계산만(만료분 표시·차단), 확정(2차) 폐기가 여기에 기록되어 실제 재고를 줄인다.
CREATE TABLE IF NOT EXISTS material_disposal (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  material_id INTEGER NOT NULL REFERENCES material(id),
  qty REAL NOT NULL DEFAULT 0,
  expiry TEXT DEFAULT '',               -- 폐기한 재고의 유통기한 (표시용)
  reason TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT '',
  created_by TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_matdisp ON material_disposal(material_id, date);

-- 유통기한 만료 '확인' 처리 — 이미 소진돼 폐기할 수 없는 만료분을 '확인함'으로 알림에서 내린다.
--  (폐기하면 자동으로 처리됨 · 이건 소진 후 폐기 불가한 건을 수동 확인하는 용도)
CREATE TABLE IF NOT EXISTS material_expiry_ack (
  material_id INTEGER NOT NULL,
  expiry TEXT NOT NULL,
  acked_at TEXT DEFAULT '',
  acked_by TEXT DEFAULT '',
  PRIMARY KEY(material_id, expiry)
);

-- 체크사항(이월 할 일) — 완료 체크 전까지 다음날로 계속 이월. 완료하면 그날 취소선으로 표시된다.
CREATE TABLE IF NOT EXISTS daily_check (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  created_date TEXT NOT NULL,       -- 처음 등록한 날 (이 날부터 이월 표시)
  done INTEGER DEFAULT 0,
  done_date TEXT DEFAULT '',        -- 완료 체크한 날
  created_by TEXT DEFAULT '',
  done_by TEXT DEFAULT '',
  created_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_dailycheck ON daily_check(done, created_date);

-- 반제품(semi) 레시피 — 반제품 1단위를 만드는 데 필요한 원재료 구성 (반제품 생산 시 원재료 차감 기준)
-- 배합비 버전 이력 — 저장할 때마다 그 시점 배합 전체를 스냅샷 (이전 배합 보존·비교·되돌리기·엑셀)
CREATE TABLE IF NOT EXISTS bom_version (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL,
  ver INTEGER NOT NULL,                -- 제품별 1, 2, 3 …
  label TEXT DEFAULT '',               -- 버전 이름 (예: 4차 (A타입))
  process TEXT DEFAULT '',             -- 제조 공정 (한 줄 = 한 단계)
  rows TEXT DEFAULT '[]',              -- 배합 행 JSON (자재명·단위 스냅샷 포함)
  batch_yield REAL DEFAULT 0,
  note TEXT DEFAULT '',                -- 변경 메모
  kind TEXT DEFAULT 'save',            -- base(기록 시작 전 배합)·save·replace(자재 일괄 교체)·delete
  saved_at TEXT DEFAULT '',
  saved_by TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_bomver ON bom_version(product_id, ver);

CREATE TABLE IF NOT EXISTS semi_bom (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  semi_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  qty_per_unit REAL DEFAULT 0,
  unit TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_semibom ON semi_bom(semi_id);

-- 완제품 배합비에 들어가는 '반제품 재료' — 완제품 1배합당 반제품 소요량 (생산 시 반제품 재고 차감 기준)
CREATE TABLE IF NOT EXISTS semi_ingredient (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES product(id),   -- 이 반제품을 쓰는 완제품(빵)
  semi_id INTEGER NOT NULL REFERENCES product(id),      -- 재료로 쓰이는 반제품 (product.is_semi=1)
  qty_per_unit REAL DEFAULT 0,                          -- 완제품 1배합당 반제품 소요량 (반제품 재고 단위 기준)
  unit TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_semiing ON semi_ingredient(product_id);

-- 반제품 생산 — 완제품 생산실적/집계와 분리된 별도 기록 (반제품은 판매 완제품이 아니므로 production 테이블에 안 넣는다)
CREATE TABLE IF NOT EXISTS semi_production (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  semi_id INTEGER NOT NULL REFERENCES product(id),
  batches REAL NOT NULL DEFAULT 0,                      -- 배합수 (원재료 차감 기준)
  qty REAL NOT NULL DEFAULT 0                           -- 생산량 = 배합수 × 1배합당 생산수량(batch_yield)
);
CREATE INDEX IF NOT EXISTS idx_semiprod ON semi_production(semi_id, date);

-- 반제품(자재) 생산 입력 — 재로드용(배합수 보존). 재고 반영은 material_in(note='[반제품생산]')/material_usage로 처리.
CREATE TABLE IF NOT EXISTS semi_mat_prod (
  date TEXT NOT NULL,
  material_id INTEGER NOT NULL REFERENCES material(id),   -- 반제품 자재
  batches REAL NOT NULL DEFAULT 0,
  qty REAL NOT NULL DEFAULT 0,                            -- 생산량 = 배합수 × 1배합당 생산량
  UNIQUE(date, material_id)
);
CREATE INDEX IF NOT EXISTS idx_semimatprod ON semi_mat_prod(material_id, date);

-- 반제품 소비 기록 — 완제품 생산 저장 시 백엔드가 자동 기록 (반제품 재고 차감의 근거)
CREATE TABLE IF NOT EXISTS semi_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  semi_id INTEGER NOT NULL REFERENCES product(id),
  product_id INTEGER,                                   -- 어떤 완제품 생산에서 소비했는지
  qty REAL NOT NULL DEFAULT 0,
  UNIQUE(date, semi_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_semiusage ON semi_usage(semi_id, date);

-- 원료 수불부 '출력용' 스냅샷 — 사용자가 임시 수정·행선택한 상태를 날짜별로 저장(원본 데이터와 무관, 인쇄 이력용)
CREATE TABLE IF NOT EXISTS ledger_print (
  date TEXT PRIMARY KEY,
  html TEXT DEFAULT '',
  saved_at TEXT DEFAULT '',
  saved_by TEXT DEFAULT ''
);

-- 발주서 — 자재 부족 시 거래처에 보내는 주문서 (품목은 작성 시점 스냅샷 JSON)
CREATE TABLE IF NOT EXISTS purchase_order (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,                  -- 발주일
  partner_id INTEGER REFERENCES partner(id),
  partner_name TEXT DEFAULT '',        -- 미등록 거래처 직접 입력 시 이름 (partner_id 없이도 발주 가능)
  due TEXT DEFAULT '',                 -- 납기 희망일
  note TEXT DEFAULT '',
  items TEXT DEFAULT '[]',             -- [{material_id, name, spec, unit, qty}]
  created_at TEXT DEFAULT (datetime('now','localtime')),
  created_by TEXT DEFAULT '',
  sent_at TEXT DEFAULT '',             -- 메일 발송 시각
  sent_to TEXT DEFAULT '',             -- 발송 수신 주소
  received_at TEXT DEFAULT '',         -- 첫 입고 처리 시각 (입고 기록이 있으면 채워짐 — 삭제 잠금 판단용)
  received_by TEXT DEFAULT '',         -- 첫 입고 처리한 사용자
  receipts TEXT DEFAULT '[]',          -- 입고 이력 [{no,date,at,by,in_ids,items:[{i,qty,price}]}] — 분할 입고 지원
  closed_at TEXT DEFAULT '',           -- 잔량 종결(남은 수량을 더 받지 않음) 시각 → '완료'
  closed_by TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_po_date ON purchase_order(date);

-- AI 질문 기록 — 누가 무엇을 물었고 어떤 조회가 실행됐는지 (질문 문장·DB 구조만 외부 AI로 전송, 데이터는 전송 안 함)
CREATE TABLE IF NOT EXISTS ai_log (
  id INTEGER PRIMARY KEY,
  at TEXT DEFAULT (datetime('now','localtime')),
  username TEXT DEFAULT '',
  question TEXT DEFAULT '',
  sql TEXT DEFAULT '',
  title TEXT DEFAULT '',
  rows INTEGER DEFAULT 0,
  ok INTEGER DEFAULT 0,
  error TEXT DEFAULT '',
  model TEXT DEFAULT ''
);
-- 견적 계산 (신제품 계약 단가) — 화면 입력값 전체를 JSON으로 저장, 이름·거래처로 찾기
CREATE TABLE IF NOT EXISTS quote (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  partner TEXT DEFAULT '',
  data TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now','localtime')),
  created_by TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',
  updated_by TEXT DEFAULT ''
);
-- 파렛트 관리 — 완제품과 함께 나간 파렛트를 거래처별로 기록 (원부자재 재고와 분리된 장부)
CREATE TABLE IF NOT EXISTS pallet_move (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  kind TEXT DEFAULT 'out',             -- out=출고 (회수 in은 운용 방식 확정 후 추가)
  material_id INTEGER,                 -- 파렛트 종류 = 부재료 ('파렛트' 체크 is_pallet=1)
  partner_id INTEGER,
  partner_name TEXT DEFAULT '',
  qty REAL DEFAULT 0,
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','localtime')),
  created_by TEXT DEFAULT '',
  src TEXT DEFAULT ''                  -- ''=파렛트 관리에서 입력 / 'ship'=일일 입력 완제품 출고 행에서 자동 (그 화면에서만 수정)
);
CREATE INDEX IF NOT EXISTS idx_pallet_date ON pallet_move(date);

-- 운송비 (일일 입력 > 운송비) — 1행 = 운송 1건. 운송회사는 거래처(유형 '운송사') 또는 택배사(courier 코드 → 배송조회 링크)
CREATE TABLE IF NOT EXISTS freight (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  kind TEXT DEFAULT '',                -- 화물/용차/택배/퀵/직배송
  origin TEXT DEFAULT '',              -- 출발지
  dest TEXT DEFAULT '',                -- 도착지
  dest_partner_id INTEGER,             -- 도착지 거래처 (출고에서 불러온 경우)
  carrier_id INTEGER,                  -- 운송회사 = 거래처(유형 '운송사')
  courier TEXT DEFAULT '',             -- 택배사 코드 (cj·hanjin·lotte …) — carrier_id 대신
  vehicle TEXT DEFAULT '',             -- 차량·톤수 (예: 1톤 냉동탑차)
  waybill TEXT DEFAULT '',             -- 운송장 번호
  cost REAL DEFAULT 0,                 -- 비용(원) = 공급가
  vat REAL DEFAULT 0,                  -- 부가세(원) — '부가세 10%' 체크 시 공급가×10%
  pay TEXT DEFAULT '',                 -- 결제: 월정산/선불/착불/현금
  note TEXT DEFAULT '',
  created_by TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_freight_date ON freight(date);
-- AI 자주 쓰는 질문 (사용자별 ☆)
CREATE TABLE IF NOT EXISTS ai_req (
  id INTEGER PRIMARY KEY,
  at TEXT DEFAULT (datetime('now','localtime')),
  username TEXT NOT NULL,
  kind TEXT NOT NULL,              -- use=AI 사용 / money=AI 답변에서 금액 보기
  keys TEXT DEFAULT '',            -- money: 필요한 금액 권한(MONEY_FINE, 쉼표)
  question TEXT DEFAULT '',
  status TEXT DEFAULT 'wait',      -- wait / ok / no
  done_at TEXT DEFAULT '',
  done_by TEXT DEFAULT '',
  UNIQUE(username, kind)
);
CREATE TABLE IF NOT EXISTS ai_fav (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL,
  question TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(username, question)
);

-- 수금(입금) — 거래처별 미수금(매출−수금) 관리
CREATE TABLE IF NOT EXISTS receipt (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,                  -- 수금일
  partner_id INTEGER REFERENCES partner(id),
  amount REAL NOT NULL DEFAULT 0,      -- 수금액(원)
  method TEXT DEFAULT '',              -- 계좌이체/현금/카드/어음 등
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','localtime')),
  created_by TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_receipt ON receipt(partner_id, date);

-- 지급(출금) — 매입처별 미지급금(매입−지급) 관리. receipt(수금)의 대칭.
CREATE TABLE IF NOT EXISTS payment (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,                  -- 지급일
  partner_id INTEGER REFERENCES partner(id),
  amount REAL NOT NULL DEFAULT 0,      -- 지급액(원)
  method TEXT DEFAULT '',              -- 계좌이체/현금/카드/어음 등
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','localtime')),
  created_by TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_payment ON payment(partner_id, date);

-- 수주(주문) — 거래처 주문 접수 → 출고로 이행
CREATE TABLE IF NOT EXISTS sales_order (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,                  -- 주문일
  partner_id INTEGER REFERENCES partner(id),
  due TEXT DEFAULT '',                 -- 납기 희망일
  status TEXT DEFAULT '접수',           -- 접수/완료/취소
  note TEXT DEFAULT '',
  items TEXT DEFAULT '[]',             -- [{product_id, name, qty}]
  created_at TEXT DEFAULT (datetime('now','localtime')),
  created_by TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_so ON sales_order(date);

-- 앱 설정 (전역 키-값)
CREATE TABLE IF NOT EXISTS app_setting (
  key TEXT PRIMARY KEY,
  value TEXT DEFAULT ''
);

-- 사용자별 설정 (개인 메일 계정 등 — [내 설정]에서 편집)
CREATE TABLE IF NOT EXISTS user_setting (
  username TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT DEFAULT '',
  PRIMARY KEY(username, key)
);

-- 보낸 메일 이력 (발주서 등 모든 발송 기록 — 사용자별 보낸 메일함·재발송용)
CREATE TABLE IF NOT EXISTS sent_mail (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL,              -- 보낸 사람 (로그인 계정)
  to_addr TEXT DEFAULT '',            -- 받는사람 (쉼표 구분)
  cc TEXT DEFAULT '',                 -- 참조
  subject TEXT DEFAULT '',
  body_html TEXT DEFAULT '',          -- 본문 HTML (재발송·미리보기용)
  attach_names TEXT DEFAULT '',       -- 첨부 파일명 (쉼표 구분 · 데이터는 저장 안 함)
  po_id INTEGER DEFAULT 0,            -- 연결된 발주서 (있으면)
  status TEXT DEFAULT 'sent',         -- sent(성공) / failed(실패)
  error TEXT DEFAULT '',              -- 실패 사유
  at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_sentmail_user ON sent_mail(username, id);

-- 메일 상용구(템플릿) — 자주 쓰는 본문을 저장해 한 번에 삽입 (팀 공용)
CREATE TABLE IF NOT EXISTS mail_template (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  body TEXT DEFAULT '',               -- 본문 HTML
  sort INTEGER DEFAULT 0,
  created_by TEXT DEFAULT '',
  at TEXT DEFAULT (datetime('now','localtime'))
);

-- 자재 사용처: 자재×제품×일 실측 사용량 (원료수불부 매트릭스)
-- product_id NULL = 기타 사용 (생산과 무관한 자재 사용 — 테스트/청소/타용도)
CREATE TABLE IF NOT EXISTS material_usage (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  material_id INTEGER NOT NULL REFERENCES material(id),
  product_id INTEGER REFERENCES product(id),
  qty REAL NOT NULL DEFAULT 0,
  block TEXT DEFAULT '',               -- 배합 구분: 반죽/토핑/''(구분 없음 — 실측 등)
  UNIQUE(date, material_id, product_id, block)
);
CREATE INDEX IF NOT EXISTS idx_matusage_date ON material_usage(date);
CREATE INDEX IF NOT EXISTS idx_matusage_mat ON material_usage(material_id, date);

-- 완제품 LOT 스냅샷 (수불부 우측 블록: 생산일자별 재고/출고 + 소비기한)
CREATE TABLE IF NOT EXISTS lot_snapshot (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES product(id),
  kind TEXT NOT NULL,                  -- 'stock' 재고 / 'out' 출고
  slot INTEGER DEFAULT 0,
  qty REAL NOT NULL DEFAULT 0,
  made_date TEXT DEFAULT '',           -- 생산일자
  expiry TEXT DEFAULT ''               -- 소비기한
);
CREATE INDEX IF NOT EXISTS idx_lot_date ON lot_snapshot(date);

-- 원재료 용도별 사용량 (도넛/소보로토핑/단백질/추가/테스트 배합)
CREATE TABLE IF NOT EXISTS material_usage_type (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  material_id INTEGER NOT NULL REFERENCES material(id),
  type TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  UNIQUE(date, material_id, type)
);
CREATE INDEX IF NOT EXISTS idx_mut_date ON material_usage_type(material_id, date);

-- 인원·가동 (라인×일)
CREATE TABLE IF NOT EXISTS staffing (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  line_id INTEGER REFERENCES line(id),
  headcount REAL DEFAULT 0,
  agency_count REAL DEFAULT 0,         -- 용역 인원수 (이름 없이 — 투입인원에서 '＋ 용역'으로 추가)
  agency_hours REAL DEFAULT 0,         -- 용역 총 투입시간 합 (노무비 = 용역 총시간 × 용역시급)
  agency_wage REAL DEFAULT 0,          -- 용역 시급
  target_hours REAL DEFAULT 0,         -- 그날의 목표가동 시간 (0이면 라인 정상가동시간 사용)
  work_hours REAL DEFAULT 0,
  stop_reason TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_staffing_date ON staffing(date);

CREATE TABLE IF NOT EXISTS staffing_member (
  staffing_id INTEGER NOT NULL REFERENCES staffing(id) ON DELETE CASCADE,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  hours REAL DEFAULT 0,                -- 개인별 투입 시간 (노무비 = 시급 × 시간)
  PRIMARY KEY(staffing_id, staff_id)
);

-- 용역 개인별 투입 (용역마다 시급이 다름 — staffing의 agency_* 집계 컬럼은 하위호환용 유지)
CREATE TABLE IF NOT EXISTS staffing_agency (
  staffing_id INTEGER NOT NULL REFERENCES staffing(id) ON DELETE CASCADE,
  seq INTEGER DEFAULT 0,
  hours REAL DEFAULT 0,
  wage REAL DEFAULT 0,
  gender TEXT DEFAULT '',              -- 남/여
  partner_id INTEGER                   -- 용역 업체 (partner.type='용역업체') — 업체별 정산용
);
CREATE INDEX IF NOT EXISTS idx_staffagency ON staffing_agency(staffing_id);

-- LOT별 소비기한 (생산일마다 개별 지정 — 미입력 시 생산일 + 제품 소비일로 폴백)
CREATE TABLE IF NOT EXISTS lot_expiry (
  product_id INTEGER NOT NULL REFERENCES product(id),
  made TEXT NOT NULL DEFAULT '',       -- 생산일 ('' = 이월/생산일 미상 LOT)
  expiry TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(product_id, made)
);

-- 포장 세트 구성원 (다대다) — 한 부재료가 여러 세트에 동시에 속할 수 있다
-- 예: '리바이 무지 135개입 BOX'가 A제품 세트와 B제품 세트 양쪽에 포함
CREATE TABLE IF NOT EXISTS pack_set_member (
  set_name TEXT NOT NULL,
  material_id INTEGER NOT NULL REFERENCES material(id) ON DELETE CASCADE,
  PRIMARY KEY (set_name, material_id)
);
CREATE INDEX IF NOT EXISTS idx_psm_mat ON pack_set_member(material_id);

-- 거래처별 판매 단가 — 없으면 product.unit_price(기본 단가) 사용
CREATE TABLE IF NOT EXISTS product_price (
  product_id INTEGER NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  partner_id INTEGER NOT NULL REFERENCES partner(id) ON DELETE CASCADE,
  price REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, partner_id)
);

-- 생산 LOT 소비기한 분할 (한 생산분을 수량별로 여러 소비기한으로 나눔)
-- 예: 7/9 생산 1,000개 → 300개(07-11) + 700개(07-12). lot_expiry(단일)보다 우선.
CREATE TABLE IF NOT EXISTS lot_plan (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES product(id),
  made TEXT NOT NULL DEFAULT '',        -- 생산일
  seq INTEGER DEFAULT 0,
  qty REAL NOT NULL DEFAULT 0,
  expiry TEXT NOT NULL DEFAULT '',
  pack_mid INTEGER,                     -- 이 구간의 포장 부재료(material.id) — 단일 자재 선택 시
  pack_set TEXT DEFAULT '',             -- 이 구간의 포장 세트명 (세트 선택 시 — 세트 전원 소모)
  partner_id INTEGER                    -- 이 구간의 납품처 (거래처 분배와 연동 — 출고 시 자동 선택)
);
CREATE INDEX IF NOT EXISTS idx_lotplan ON lot_plan(product_id, made);

-- 완제품 폐기 (만료/불량 — LOT 단위 기록, 재고 = 기초 + 생산 − 출고 − 폐기)
CREATE TABLE IF NOT EXISTS disposal (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,                  -- 폐기일
  product_id INTEGER NOT NULL REFERENCES product(id),
  qty REAL NOT NULL DEFAULT 0,
  prod_date TEXT DEFAULT '',           -- 폐기한 LOT의 생산일자 ('' = 미상)
  reason TEXT DEFAULT '',              -- 소비기한 만료/불량/파손/기타
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_disposal_date ON disposal(date);

-- 재고 시작점 (임포트 시 첫 시트의 전일재고 = 기초재고)
CREATE TABLE IF NOT EXISTS opening_stock (
  kind TEXT NOT NULL,                  -- 'product' / 'material'
  ref_id INTEGER NOT NULL,
  date TEXT NOT NULL,                  -- 이 날짜 이전 재고
  qty REAL NOT NULL DEFAULT 0,
  PRIMARY KEY(kind, ref_id)
);

-- 사용자 (admin=전체 / op=시급 제외 전체 / guest=보기 전용)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'guest',
  duty TEXT NOT NULL DEFAULT 'all',    -- 담당(복수 가능, 콤마): production,shipment,usage,staffing,stock,lot
                                       -- 'all'=전체 / 'none'=담당 없음 — 일일 입력 저장 범위 제한
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 일일 생산 현장 사진 (날짜별 첨부 — exe 옆 DayPhoto/ 폴더에 파일 저장)
CREATE TABLE IF NOT EXISTS day_photo (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  file TEXT NOT NULL,                  -- DayPhoto/ 폴더 내 파일명
  note TEXT DEFAULT '',
  at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_dayphoto_date ON day_photo(date);

-- 사내 채팅은 별도 DB(rebyproduct_chat.db)로 분리 — CHAT_SCHEMA 참고

-- 수정 이력
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT DEFAULT (datetime('now','localtime')),
  action TEXT,                         -- save_day/update_master/…
  detail TEXT,
  username TEXT DEFAULT ''             -- 누가 (로그인 사용자)
);

-- 주간 생산·출고 스케줄 — 계획이 자주 바뀌므로 주(월요일 기준) 단위 JSON 한 덩어리로 저장(유연).
--   data = {title, note, author, legend, refNote, shipDates:[...], groups:[{name, shipDate, expiry, memo,
--           items:[{product_id, label, qty, pack, boxes, expiry, partner, memo}]}]}
CREATE TABLE IF NOT EXISTS schedule (
  week_start TEXT PRIMARY KEY,          -- 그 주 월요일(ISO) — 주간 식별
  data TEXT NOT NULL DEFAULT '{}',      -- 스케줄 전체 JSON
  updated_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT DEFAULT ''
);

-- 생산 스케줄 — 출고 스케줄 제품을 요일(월~일)에 드래그해 배치한 보드. 배치 수량 = 그날 생산 계획.
CREATE TABLE IF NOT EXISTS prod_schedule (
  week_start TEXT PRIMARY KEY,          -- 그 주 월요일(ISO)
  data TEXT NOT NULL DEFAULT '{}',      -- {placements:[{product_id,label,day,qty,pack,boxes}], ...}
  updated_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT DEFAULT ''
);
"""


def connect() -> sqlite3.Connection:
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


# ── 사내 채팅 전용 DB ─────────────────────────
# 업무 DB와 분리한 이유: 대화는 원장 데이터가 아니라 휘발성 소통 기록 —
# 백업/보관 주기가 다르고, 통째로 지워도 재고·생산 데이터에 영향이 없어야 한다.
CHAT_SCHEMA = """
PRAGMA journal_mode=WAL;

CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,                   -- 대화 날짜 — 채팅창은 이 값 기준으로 하루마다 갱신
  username TEXT NOT NULL,
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'user',   -- user(사람) / system(감사로그 자동 기록)
  mentions TEXT DEFAULT '',            -- ',홍길동,admin,' 형태 — LIKE '%,이름,%'로 조회
  file TEXT DEFAULT '',                -- 첨부 저장 파일명 (ChatFile/)
  fname TEXT DEFAULT '',               -- 첨부 원본 파일명 (표시·다운로드용)
  fkind TEXT DEFAULT '',               -- image(인라인 표시) / file(다운로드 링크)
  reply_to INTEGER DEFAULT 0,          -- 답장 대상 메시지 id (0=일반)
  pinned INTEGER DEFAULT 0,            -- 공지 고정 (1=상단 고정)
  edited INTEGER DEFAULT 0,            -- 수정됨 표시
  deleted INTEGER DEFAULT 0,           -- 삭제됨 (본문·첨부는 비우고 자리만 남김)
  at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_chat_day ON chat(day, id);

-- 읽음 표시 — 사용자마다 '어디까지 읽었는지'만 기록 (메시지×사용자 조합을 쌓지 않음)
CREATE TABLE IF NOT EXISTS chat_read (
  username TEXT PRIMARY KEY,
  last_id INTEGER NOT NULL DEFAULT 0,
  at TEXT DEFAULT (datetime('now','localtime'))
);

-- 이모지 반응 (작업 지시 확인 등) — 메시지×사용자×이모지 조합
CREATE TABLE IF NOT EXISTS chat_reaction (
  msg_id INTEGER NOT NULL,
  username TEXT NOT NULL,
  emoji TEXT NOT NULL,
  at TEXT DEFAULT (datetime('now','localtime')),
  PRIMARY KEY(msg_id, username, emoji)
);
CREATE INDEX IF NOT EXISTS idx_chat_reaction_msg ON chat_reaction(msg_id);
"""


def chat_connect() -> sqlite3.Connection:
    con = sqlite3.connect(CHAT_DB_PATH)
    con.row_factory = sqlite3.Row
    return con


CHAT_RETENTION_DAYS = 90     # 이 기간이 지난 대화는 자동 삭제 (0이면 영구 보관)


def purge_old_chat(file_dir=None) -> int:
    """보관 주기가 지난 대화 삭제 — 첨부 파일도 함께 정리. 삭제 건수 반환."""
    if CHAT_RETENTION_DAYS <= 0:
        return 0
    import datetime as _dt
    cut = (_dt.date.today() - _dt.timedelta(days=CHAT_RETENTION_DAYS)).isoformat()
    con = chat_connect()
    try:
        olds = [r["file"] for r in con.execute(
            "SELECT file FROM chat WHERE day<? AND COALESCE(file,'')!=''", (cut,))]
        n = con.execute("DELETE FROM chat WHERE day<?", (cut,)).rowcount
        con.commit()
    finally:
        con.close()
    if file_dir:
        for f in olds:
            try:
                (file_dir / f).unlink(missing_ok=True)
            except OSError:
                pass
    return n


def init_chat_db() -> None:
    """채팅 DB 생성 + (1회) 본 DB에 있던 기존 채팅 이관."""
    con = chat_connect()
    con.executescript(CHAT_SCHEMA)
    cols = [r[1] for r in con.execute("PRAGMA table_info(chat)")]
    if "day" not in cols:      # 예전 채팅 DB → day 컬럼 보강
        con.execute("ALTER TABLE chat ADD COLUMN day TEXT DEFAULT ''")
        con.execute("UPDATE chat SET day=substr(at,1,10) WHERE COALESCE(day,'')=''")
        con.execute("CREATE INDEX IF NOT EXISTS idx_chat_day ON chat(day, id)")
    for col, ddl in (("kind", "TEXT NOT NULL DEFAULT 'user'"), ("mentions", "TEXT DEFAULT ''"),
                     ("file", "TEXT DEFAULT ''"), ("fname", "TEXT DEFAULT ''"),
                     ("fkind", "TEXT DEFAULT ''"),
                     ("reply_to", "INTEGER DEFAULT 0"), ("pinned", "INTEGER DEFAULT 0"),
                     ("edited", "INTEGER DEFAULT 0"), ("deleted", "INTEGER DEFAULT 0")):
        if col not in cols:
            con.execute(f"ALTER TABLE chat ADD COLUMN {col} {ddl}")
    con.commit()
    # 본 DB(rebyproduct.db)에 남아 있던 chat 테이블 → 채팅 DB로 옮기고 원본은 제거
    main = connect()
    try:
        if main.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='chat'").fetchone():
            old = list(main.execute("SELECT username, text, at FROM chat ORDER BY id"))
            if old and con.execute("SELECT COUNT(*) c FROM chat").fetchone()["c"] == 0:
                con.executemany("INSERT INTO chat(day, username, text, at) VALUES(?,?,?,?)",
                                [((r["at"] or "")[:10], r["username"], r["text"], r["at"]) for r in old])
                con.commit()
            main.execute("DROP TABLE chat")
            main.commit()
    finally:
        main.close()
    con.close()


# 품목코드 — 완제품/반제품/원자재/부자재 각각 별도 시리즈. (kind → (table, where, prefix))
#  · 완제품 = product(is_semi=0)  · 반제품 = material(is_semi=1)  · 원자재 = material(raw)  · 부자재 = material(sub)
ITEM_CODE = {
    "product": ("product", "COALESCE(is_semi,0)=0", "FG"),
    "semi":    ("material", "COALESCE(is_semi,0)=1", "SF"),
    "raw":     ("material", "kind='raw' AND COALESCE(is_semi,0)=0", "RM"),
    "sub":     ("material", "kind='sub' AND COALESCE(is_semi,0)=0", "SM"),
    "cons":    ("material", "kind='cons' AND COALESCE(is_semi,0)=0", "CS"),   # 소모품 (장갑·A4·세제 등 — 쓰면 없어지는 것)
    "equip":   ("material", "kind='equip' AND COALESCE(is_semi,0)=0", "EQ"),  # 비품 (스크래퍼·저울·바구니 등 — 계속 쓰는 것)
}


def _max_code_num(con, table, where, prefix):
    mx = 0
    for (c,) in con.execute(f"SELECT code FROM {table} WHERE {where} AND code LIKE ?", (prefix + "%",)):
        try:
            mx = max(mx, int(str(c)[len(prefix):]))
        except (ValueError, TypeError):
            pass
    return mx


def next_item_code(con, kind):
    """그 품목 유형의 다음 코드(예: RM0007). 유형 미상이면 빈 문자열."""
    spec = ITEM_CODE.get(kind)
    if not spec:
        return ""
    table, where, prefix = spec
    return f"{prefix}{_max_code_num(con, table, where, prefix) + 1:04d}"


def _backfill_item_codes(con):
    """코드 없는 기존 품목에 유형별 순번 코드 부여 (sort,id 순). 이미 있으면 건너뜀 → 재실행 안전."""
    for table, where, prefix in ITEM_CODE.values():
        n = _max_code_num(con, table, where, prefix)
        for (rid,) in con.execute(
                f"SELECT id FROM {table} WHERE {where} AND COALESCE(code,'')='' ORDER BY sort, id").fetchall():
            n += 1
            con.execute(f"UPDATE {table} SET code=? WHERE id=?", (f"{prefix}{n:04d}", rid))


def init_db() -> None:
    con = connect()
    con.executescript(SCHEMA)
    # 기존 DB 마이그레이션 (CREATE IF NOT EXISTS는 기존 테이블에 새 컬럼을 안 붙임)
    cols = [r[1] for r in con.execute("PRAGMA table_info(shipment)")]
    if "prod_date" not in cols:
        con.execute("ALTER TABLE shipment ADD COLUMN prod_date TEXT DEFAULT ''")
    if "expiry" not in cols:
        con.execute("ALTER TABLE shipment ADD COLUMN expiry TEXT DEFAULT ''")
    if "lot_no" not in cols:
        con.execute("ALTER TABLE shipment ADD COLUMN lot_no INTEGER DEFAULT 0")
    bcols = [r[1] for r in con.execute("PRAGMA table_info(bom)")]
    for col, ddl in [("block", "TEXT DEFAULT ''"), ("batch_qty", "REAL DEFAULT 0"),
                     ("block_yield", "REAL DEFAULT 0"), ("partner_id", "INTEGER")]:
        if col not in bcols:
            con.execute(f"ALTER TABLE bom ADD COLUMN {col} {ddl}")
    if "partner_ids" not in bcols:
        con.execute("ALTER TABLE bom ADD COLUMN partner_ids TEXT DEFAULT ''")
        # 1회 이관: 단일 partner_id → 복수 partner_ids
        con.execute("""UPDATE bom SET partner_ids = CAST(partner_id AS TEXT)
            WHERE partner_id IS NOT NULL AND COALESCE(partner_ids,'')=''""")
    # 반제품 생산을 production → semi_production 으로 이관 (반제품은 완제품 생산실적/집계에서 분리).
    # ⚠️ is_semi 컬럼 보강(아래)보다 먼저 실행되므로, 구 DB(컬럼 없음)에서 크래시하지 않게 컬럼 존재를 먼저 확인.
    # 구 DB엔 is_semi 컬럼 자체가 없어 반제품도 없다 → 건너뛰어도 안전(다음 기동에 이관).
    _pcols = [r[1] for r in con.execute("PRAGMA table_info(product)")]
    _prcols = [r[1] for r in con.execute("PRAGMA table_info(production)")]
    if "is_semi" in _pcols and "batches" in _prcols:
        con.execute("""INSERT INTO semi_production(date, semi_id, batches, qty)
            SELECT pr.date, pr.product_id, COALESCE(pr.batches,0), pr.prod_qty
            FROM production pr JOIN product p ON p.id=pr.product_id
            WHERE COALESCE(p.is_semi,0)=1""")
        con.execute("""DELETE FROM production WHERE product_id IN
            (SELECT id FROM product WHERE COALESCE(is_semi,0)=1)""")
    # (구) plan_split → prod_split 이관 후 제거 (분배 기준을 계획→생산으로 변경, 2026-07-14)
    if con.execute("SELECT name FROM sqlite_master WHERE name='plan_split'").fetchone():
        con.execute("""INSERT INTO prod_split(date, product_id, partner_id, qty)
            SELECT date, product_id, partner_id, qty FROM plan_split""")
        con.execute("DROP TABLE plan_split")
    smcols = [r[1] for r in con.execute("PRAGMA table_info(staffing_member)")]
    if "hours" not in smcols:
        con.execute("ALTER TABLE staffing_member ADD COLUMN hours REAL DEFAULT 0")
    # 출근·퇴근 시각(HH:MM) + 휴게(분) — 입력 시 근무시간(hours) 자동 계산. 옛 행은 빈값(수동 hours 사용).
    if "start_time" not in smcols:
        con.execute("ALTER TABLE staffing_member ADD COLUMN start_time TEXT DEFAULT ''")
    if "end_time" not in smcols:
        con.execute("ALTER TABLE staffing_member ADD COLUMN end_time TEXT DEFAULT ''")
    if "break_min" not in smcols:
        con.execute("ALTER TABLE staffing_member ADD COLUMN break_min REAL DEFAULT 0")
    # 출고 단가 스냅샷 — 저장 시점의 판매가를 기록해 나중에 단가를 바꿔도 과거 금액이 안 바뀌게
    # (0이면 스냅샷 없음 = 기존 행 → 계산 시 현재 제품 단가로 폴백)
    if "unit_price" not in [r[1] for r in con.execute("PRAGMA table_info(shipment)")]:
        con.execute("ALTER TABLE shipment ADD COLUMN unit_price REAL DEFAULT 0")
    # 출고 행의 파렛트 (종류=부재료 id, 수량) — 저장 시 pallet_move(src='ship')로 기록돼 파렛트 재고 차감
    scols = [r[1] for r in con.execute("PRAGMA table_info(shipment)")]
    if "pallet_qty" not in scols:
        con.execute("ALTER TABLE shipment ADD COLUMN pallet_qty REAL DEFAULT 0")
    if "pallet_mid" not in scols:
        con.execute("ALTER TABLE shipment ADD COLUMN pallet_mid INTEGER")
    # 출고 행의 빵상자 (파렛트와 따로 — v1.139.0~). 저장 시 pallet_move(src='ship')로 기록돼 빵상자 재고 차감
    if "box_qty" not in scols:
        con.execute("ALTER TABLE shipment ADD COLUMN box_qty REAL DEFAULT 0")
    if "box_mid" not in scols:
        con.execute("ALTER TABLE shipment ADD COLUMN box_mid INTEGER")
    if "src" not in [r[1] for r in con.execute("PRAGMA table_info(pallet_move)")]:
        con.execute("ALTER TABLE pallet_move ADD COLUMN src TEXT DEFAULT ''")
    # 입고 없는 재고의 제조일자 수동 입력 — material_expiry에 made 컬럼 보강
    if "made" not in [r[1] for r in con.execute("PRAGMA table_info(material_expiry)")]:
        con.execute("ALTER TABLE material_expiry ADD COLUMN made TEXT DEFAULT ''")
    # 반제품(중간재) — product에 is_semi 컬럼 보강
    if "is_semi" not in [r[1] for r in con.execute("PRAGMA table_info(product)")]:
        con.execute("ALTER TABLE product ADD COLUMN is_semi INTEGER DEFAULT 0")
    # 포장 세트 다대다 전환: 기존 material.pack_set(단일) → pack_set_member (1회, 중복 무시라 재실행 안전)
    con.execute("""INSERT OR IGNORE INTO pack_set_member(set_name, material_id)
                   SELECT pack_set, id FROM material WHERE COALESCE(pack_set,'')!=''""")
    ucols = [r[1] for r in con.execute("PRAGMA table_info(users)")]
    if "duty" not in ucols:
        con.execute("ALTER TABLE users ADD COLUMN duty TEXT NOT NULL DEFAULT 'all'")
    # 담당 세분화(복수 지정) 이전의 'prod'(생산 담당) → 세부 담당들로 1회 확장.
    # 새 담당 코드에 'prod'가 없어 재실행해도 다시 걸리지 않는다 (idempotent).
    con.execute("UPDATE users SET duty='production,shipment,usage,staffing,lot' WHERE duty='prod'")
    if "money_perms" not in ucols:
        # 금액 열람 권한: "mat,prod,labor,cost" 콤마 목록 — admin은 항상 전체, 나머지는 admin이 체크한 것만
        con.execute("ALTER TABLE users ADD COLUMN money_perms TEXT NOT NULL DEFAULT ''")
    lpcols = [r[1] for r in con.execute("PRAGMA table_info(lot_plan)")]
    if "pack_mid" not in lpcols:
        # LOT 분할 구간별 포장 부재료 선택 (환산·부재료 소모 계산 근거)
        con.execute("ALTER TABLE lot_plan ADD COLUMN pack_mid INTEGER")
    if "partner_id" not in lpcols:
        con.execute("ALTER TABLE lot_plan ADD COLUMN partner_id INTEGER")
    if "position" not in [r[1] for r in con.execute("PRAGMA table_info(staff)")]:
        con.execute("ALTER TABLE staff ADD COLUMN position TEXT DEFAULT ''")
    if "leave_date" not in [r[1] for r in con.execute("PRAGMA table_info(staff)")]:   # 퇴사일 — 그 다음날부터 일일 입력 인원 목록에서 제외
        con.execute("ALTER TABLE staff ADD COLUMN leave_date TEXT DEFAULT ''")
    if "pack_set" not in [r[1] for r in con.execute("PRAGMA table_info(material)")]:
        con.execute("ALTER TABLE material ADD COLUMN pack_set TEXT DEFAULT ''")
    if "pack_set" not in lpcols:
        con.execute("ALTER TABLE lot_plan ADD COLUMN pack_set TEXT DEFAULT ''")
    stcols = [r[1] for r in con.execute("PRAGMA table_info(staffing)")]
    if "target_hours" not in stcols:
        con.execute("ALTER TABLE staffing ADD COLUMN target_hours REAL DEFAULT 0")
    if "agency_count" not in stcols:
        con.execute("ALTER TABLE staffing ADD COLUMN agency_count REAL DEFAULT 0")
    # 투입 인원 = 업무별 인원수 JSON [{"role": "배합사", "n": 3}, …] (v1.138.0~ — 이름·시간 대신)
    if "roles" not in stcols:
        con.execute("ALTER TABLE staffing ADD COLUMN roles TEXT DEFAULT ''")
    if "agency_hours" not in stcols:
        con.execute("ALTER TABLE staffing ADD COLUMN agency_hours REAL DEFAULT 0")
    if "agency_wage" not in stcols:
        con.execute("ALTER TABLE staffing ADD COLUMN agency_wage REAL DEFAULT 0")
    mcols = [r[1] for r in con.execute("PRAGMA table_info(material)")]
    if "pack_count" not in mcols:
        con.execute("ALTER TABLE material ADD COLUMN pack_count REAL DEFAULT 0")
    if "created_at" not in mcols:   # 자재 최초 등록일 (단가 이력 초기 시작일 등)
        con.execute("ALTER TABLE material ADD COLUMN created_at TEXT DEFAULT ''")
    pcols = [r[1] for r in con.execute("PRAGMA table_info(product)")]
    if "image" not in pcols:
        con.execute("ALTER TABLE product ADD COLUMN image TEXT DEFAULT ''")
    for col in ("recipe_label", "recipe_process", "recipe_spec"):   # 현재 배합비의 버전 이름·제조 공정·관리 기준(JSON)
        if col not in pcols:
            con.execute(f"ALTER TABLE product ADD COLUMN {col} TEXT DEFAULT ''")
    if "vat" not in [r[1] for r in con.execute("PRAGMA table_info(freight)")]:   # 운송비 부가세
        con.execute("ALTER TABLE freight ADD COLUMN vat REAL DEFAULT 0")
    if "spec" not in [r[1] for r in con.execute("PRAGMA table_info(bom_version)")]:   # 버전별 관리 기준(수분활성도·온도·굽기)
        con.execute("ALTER TABLE bom_version ADD COLUMN spec TEXT DEFAULT ''")
    # 완제품 수불부 거래처 분리 표시 (0=미분리/기본, 1=이 제품은 거래처별 '거래처명 제품명' 행으로 분리)
    if "fin_split" not in pcols:
        con.execute("ALTER TABLE product ADD COLUMN fin_split INTEGER DEFAULT 0")
    # 일회성: 이전(v1.58.0) 버전에서 fin_split을 기본 1로 채웠던 DB는 기본 미분리(0)로 되돌린다.
    #  app_setting 플래그로 딱 한 번만 실행 → 이후 사용자가 켠 제품 설정은 보존.
    if not con.execute("SELECT 1 FROM app_setting WHERE key='fin_split_default0'").fetchone():
        con.execute("UPDATE product SET fin_split=0")
        con.execute("INSERT OR REPLACE INTO app_setting(key, value) VALUES('fin_split_default0','1')")
    prcols = [r[1] for r in con.execute("PRAGMA table_info(production)")]
    if "defect_reason" not in prcols:
        con.execute("ALTER TABLE production ADD COLUMN defect_reason TEXT DEFAULT ''")
    sacols = [r[1] for r in con.execute("PRAGMA table_info(staffing_agency)")]
    if "gender" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN gender TEXT DEFAULT ''")
    if "partner_id" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN partner_id INTEGER")
    # 용역 연장근로 — 기준 시간 초과분(ot_hours)·연장 시급(ot_wage)·확정 노무비(cost). cost NULL = 예전 행(시간×시급으로 폴백)
    if "ot_hours" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN ot_hours REAL DEFAULT 0")
    if "ot_wage" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN ot_wage REAL DEFAULT 0")
    if "cost" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN cost REAL")
    # 원부자재 입고 제조일자 (유통기한과 동일 구조)
    micols = [r[1] for r in con.execute("PRAGMA table_info(material_in)")]
    if "made_date" not in micols:
        con.execute("ALTER TABLE material_in ADD COLUMN made_date TEXT DEFAULT ''")
    # 원부자재 입고 거래처·단가 (선택 입력 — 단가 추이 그래프·월간 리포트 원천)
    if "partner" not in micols:
        con.execute("ALTER TABLE material_in ADD COLUMN partner TEXT DEFAULT ''")
    if "price" not in micols:
        con.execute("ALTER TABLE material_in ADD COLUMN price REAL DEFAULT 0")
    # 자재 소비기한 보관일수 (기준정보에서 입력 — 수불부 소비기한 자동 표시)
    mcols = [r[1] for r in con.execute("PRAGMA table_info(material)")]
    if "shelf_days" not in mcols:
        con.execute("ALTER TABLE material ADD COLUMN shelf_days INTEGER DEFAULT 0")
    # 반제품(직접 생산하는 자재) — is_semi=1이면 원재료로 직접 만들어 쓰는 자재(발효종 등).
    # batch_yield = 1배합당 생산량(자재 단위, 예: g). 레시피는 semi_bom(semi_id=이 자재, material_id=원재료, qty_per_unit=1배합당량).
    if "is_semi" not in mcols:
        con.execute("ALTER TABLE material ADD COLUMN is_semi INTEGER DEFAULT 0")
    if "batch_yield" not in mcols:
        con.execute("ALTER TABLE material ADD COLUMN batch_yield REAL DEFAULT 0")
    # 거래처: 사업자등록번호·대표자·모바일·이메일 (ERP 가져오기 + 발주서 메일)
    pcols = [r[1] for r in con.execute("PRAGMA table_info(partner)")]
    for col in ("biz_no", "ceo", "mobile", "email", "address"):
        if col not in pcols:
            con.execute(f"ALTER TABLE partner ADD COLUMN {col} TEXT DEFAULT ''")
    # 완제품 수불부 거래처별 분리 표시 — 1이면 그 거래처 몫을 '거래처명 제품명' 행으로 따로 표시 (기본 미표시)
    if "show_fin" not in pcols:
        con.execute("ALTER TABLE partner ADD COLUMN show_fin INTEGER DEFAULT 0")
    # 발주서 메일 발송 기록 + 미등록 거래처명 + 입고 처리 기록
    pocols = [r[1] for r in con.execute("PRAGMA table_info(purchase_order)")]
    for col in ("sent_at", "sent_to", "partner_name", "received_at", "received_by", "closed_at", "closed_by"):
        if col not in pocols:
            con.execute(f"ALTER TABLE purchase_order ADD COLUMN {col} TEXT DEFAULT ''")
    if "receipts" not in pocols:   # 분할 입고 이력
        con.execute("ALTER TABLE purchase_order ADD COLUMN receipts TEXT DEFAULT '[]'")
    # 용역도 출근·퇴근·휴게 입력 지원 (정직원 staffing_member와 동일)
    if "start_time" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN start_time TEXT DEFAULT ''")
    if "end_time" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN end_time TEXT DEFAULT ''")
    if "break_min" not in sacols:
        con.execute("ALTER TABLE staffing_agency ADD COLUMN break_min REAL DEFAULT 0")
    acols = [r[1] for r in con.execute("PRAGMA table_info(audit_log)")]
    if "username" not in acols:
        con.execute("ALTER TABLE audit_log ADD COLUMN username TEXT DEFAULT ''")
    lcols = [r[1] for r in con.execute("PRAGMA table_info(line)")]
    if "parent_id" not in lcols:
        con.execute("ALTER TABLE line ADD COLUMN parent_id INTEGER")
        # 1회 자동 연결: 라인명이 같은 기존 행들 = 한 물리 라인의 공정들 (가장 오래된 행이 대표)
        # 이후에는 이름과 무관하게 폼의 '소속 라인' 지정으로만 묶임 (오타 위험 제거)
        for r in con.execute("SELECT name, MIN(id) mid FROM line GROUP BY name HAVING COUNT(*)>1").fetchall():
            con.execute("UPDATE line SET parent_id=? WHERE name=? AND id!=?", (r[1], r[0], r[1]))
    # material_usage 재구성 마이그레이션: ①block 추가 ②product_id NOT NULL 해제(기타 사용)
    mu_info = list(con.execute("PRAGMA table_info(material_usage)"))
    mucols = [r[1] for r in mu_info]
    pid_notnull = any(r[1] == "product_id" and r[3] == 1 for r in mu_info)
    if "block" not in mucols or pid_notnull:
        has_block = "block" in mucols
        con.executescript(f"""
        CREATE TABLE material_usage_new (
          id INTEGER PRIMARY KEY,
          date TEXT NOT NULL,
          material_id INTEGER NOT NULL REFERENCES material(id),
          product_id INTEGER REFERENCES product(id),
          qty REAL NOT NULL DEFAULT 0,
          block TEXT DEFAULT '',
          UNIQUE(date, material_id, product_id, block)
        );
        INSERT INTO material_usage_new(id, date, material_id, product_id, qty, block)
          SELECT id, date, material_id, product_id, qty, {"block" if has_block else "''"}
          FROM material_usage;
        DROP TABLE material_usage;
        ALTER TABLE material_usage_new RENAME TO material_usage;
        CREATE INDEX IF NOT EXISTS idx_matusage_date ON material_usage(date);
        CREATE INDEX IF NOT EXISTS idx_matusage_mat ON material_usage(material_id, date);
        """)
    # 품목코드 컬럼 + 자동 부여 (완제품 FG / 반제품 SF / 원자재 RM / 부자재 SM · 각 4자리 순번)
    if "code" not in [r[1] for r in con.execute("PRAGMA table_info(product)")]:
        con.execute("ALTER TABLE product ADD COLUMN code TEXT DEFAULT ''")
    if "code" not in [r[1] for r in con.execute("PRAGMA table_info(material)")]:
        con.execute("ALTER TABLE material ADD COLUMN code TEXT DEFAULT ''")
    _backfill_item_codes(con)
    # 파렛트 여부 — 기준정보 부재료의 '파렛트' 체크 (이름 오타와 무관하게 파렛트 관리·출고 행 파렛트 칸에 나옴)
    if "category" not in [r[1] for r in con.execute("PRAGMA table_info(material)")]:   # 소모품 용도(청소·위생 …)
        con.execute("ALTER TABLE material ADD COLUMN category TEXT DEFAULT ''")
    if "expiry" not in [r[1] for r in con.execute("PRAGMA table_info(disposal)")]:   # 폐기 LOT 지정 (생산일+소비기한)
        con.execute("ALTER TABLE disposal ADD COLUMN expiry TEXT DEFAULT ''")
    if "taxfree" not in [r[1] for r in con.execute("PRAGMA table_info(material)")]:   # 면세 자재 (부가세 0)
        con.execute("ALTER TABLE material ADD COLUMN taxfree INTEGER DEFAULT 0")
    if "is_pallet" not in [r[1] for r in con.execute("PRAGMA table_info(material)")]:
        con.execute("ALTER TABLE material ADD COLUMN is_pallet INTEGER DEFAULT 0")
    if not con.execute("SELECT 1 FROM app_setting WHERE key='pallet_flag_init'").fetchone():
        # 1회: 이름에 파렛트가 들어간 기존 부재료를 체크해 둔다 (이후엔 체크만 기준 — 사용자가 해제하면 그대로)
        con.execute("""UPDATE material SET is_pallet=1 WHERE kind='sub'
            AND (name LIKE '%파렛트%' OR name LIKE '%파레트%' OR name LIKE '%팔레트%' OR UPPER(name) LIKE '%PLT%')""")
        con.execute("INSERT OR REPLACE INTO app_setting(key, value) VALUES('pallet_flag_init','1')")
    # 파렛트 부재료 단위 kg → ea (다른 개수형 부재료와 같은 표기 · 파렛트 관리·출고 행은 개수로 기록) — 플래그로 딱 한 번만, 이후 사용자가 바꾼 단위는 보존
    if not con.execute("SELECT 1 FROM app_setting WHERE key='pallet_unit_ea'").fetchone():
        con.execute("""UPDATE material SET unit='ea' WHERE COALESCE(is_pallet,0)=1 AND LOWER(COALESCE(unit,'')) IN ('kg','g')""")
        con.execute("INSERT OR REPLACE INTO app_setting(key, value) VALUES('pallet_unit_ea','1')")
    con.commit()
    con.close()


if __name__ == "__main__":
    init_db()
    print("DB initialized:", DB_PATH)
