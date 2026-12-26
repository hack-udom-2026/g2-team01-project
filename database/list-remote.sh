#!/bin/bash
# ดูรายชื่อบัญชี + พัสดุทั้งหมด ก่อนตัดสินใจลบข้อมูลทดสอบ
# ใช้: ./database/list-remote.sh <database_id หรือ ชื่อ>
#      หรือดูในเครื่อง: ./database/list-remote.sh local
set -e
cd "$(dirname "$0")/.."
TARGET="${1:-}"
MODE="--remote"
DB="$TARGET"
if [ "$(printf '%s' "$TARGET" | tr '[:upper:]' '[:lower:]')" = "local" ]; then
  MODE="--local"
  DB="DB"
fi
if [ -z "$DB" ]; then
  echo "ระบุ database เช่น: ./database/list-remote.sh <id-หรือ-ชื่อ>"
  exit 1
fi

echo "== บัญชีผู้ใช้ทั้งหมด =="
npx wrangler d1 execute "$DB" $MODE -y --command "SELECT id, name, phone, role, created_at FROM users ORDER BY id;"
echo
echo "== พัสดุทั้งหมด =="
npx wrangler d1 execute "$DB" $MODE -y --command "SELECT id, code, customer_id, item_name, status, total, created_at FROM parcels ORDER BY id;"
echo
echo "== จำนวนพัสดุของแต่ละบัญชี =="
npx wrangler d1 execute "$DB" $MODE -y --command "SELECT customer_id, COUNT(*) AS parcels FROM parcels GROUP BY customer_id;"
