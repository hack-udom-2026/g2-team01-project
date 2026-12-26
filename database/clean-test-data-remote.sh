#!/bin/bash
# ลบข้อมูลทดสอบ: เห็นรายการก่อน → พิมพ์ id ที่จะลบ → ยืนยัน YES ก่อนลบ
# ใช้: ./database/clean-test-data-remote.sh <database_id หรือ ชื่อ>
#      หรือซ้อมในเครื่อง: ./database/clean-test-data-remote.sh local
cd "$(dirname "$0")/.."
TARGET="${1:-}"
MODE="--remote"
DB="$TARGET"
if [ "$(printf '%s' "$TARGET" | tr '[:upper:]' '[:lower:]')" = "local" ]; then
  MODE="--local"
  DB="DB"
fi
if [ -z "$DB" ]; then
  echo "ระบุ database เช่น: ./database/clean-test-data-remote.sh <id-หรือ-ชื่อ>"
  exit 1
fi
run() { npx wrangler d1 execute "$DB" $MODE -y "$@"; }

echo "== บัญชีผู้ใช้ทั้งหมด =="
run --command "SELECT id, name, phone, role FROM users ORDER BY id;"
echo "== พัสดุทั้งหมด =="
run --command "SELECT id, code, customer_id, item_name, status, total FROM parcels ORDER BY id;"
echo
echo "คำเตือน: ถ้าลบบัญชีที่ยังมีพัสดุ พัสดุของบัญชีนั้นจะหายไปจากหน้าเว็บทั้งหมด (ให้ลบพัสดุก่อน)"
read -p "id พัสดุที่จะลบ (คั่นด้วยเว้นวรรค, เว้นว่าง = ไม่ลบ): " PIDS
read -p "id บัญชีที่จะลบ (คั่นด้วยเว้นวรรค, เว้นว่าง = ไม่ลบ): " UIDS

SQL=""
for id in $PIDS; do
  if [[ "$id" =~ ^[0-9]+$ ]]; then
    SQL+="DELETE FROM notifications WHERE parcel_id = $id; DELETE FROM parcels WHERE id = $id; "
  else
    echo "ข้าม (ไม่ใช่ตัวเลข): $id"
  fi
done
for uid in $UIDS; do
  if [[ "$uid" =~ ^[0-9]+$ ]]; then
    SQL+="DELETE FROM sessions WHERE user_id = $uid; DELETE FROM saved_addresses WHERE user_id = $uid; DELETE FROM messages WHERE sender_id = $uid OR receiver_id = $uid; DELETE FROM notifications WHERE admin_id = $uid; DELETE FROM users WHERE id = $uid; "
  else
    echo "ข้าม (ไม่ใช่ตัวเลข): $uid"
  fi
done
if [ -z "$SQL" ]; then echo "ไม่ได้เลือกอะไร จบโดยไม่ลบ"; exit 0; fi

echo
echo "SQL ที่จะรัน (ยังไม่ได้ลบ):"
echo "$SQL"
echo
read -p "พิมพ์ YES เพื่อยืนยันว่าลบจริง: " OK
if [ "$OK" != "YES" ]; then echo "ยกเลิกแล้ว ไม่ลบอะไร"; exit 0; fi

TMP=$(mktemp /tmp/clean-XXXXXX.sql)
printf '%s' "$SQL" > "$TMP"
run --file "$TMP"
rm -f "$TMP"

echo
echo "== บัญชีที่เหลือหลังลบ =="
run --command "SELECT id, name, phone, role FROM users ORDER BY id;"
echo "== พัสดุที่เหลือหลังลบ =="
run --command "SELECT id, code, customer_id, item_name, status FROM parcels ORDER BY id;"
