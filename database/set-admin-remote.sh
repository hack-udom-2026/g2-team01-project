#!/bin/bash
# ตั้ง adam03 เป็นแอดมิน + ตั้งรหัสผ่านใหม่ (พิมพ์เอง จอไม่แสดงรหัส)
# ใช้: ./database/set-admin-remote.sh <database_id หรือ ชื่อ>
# ซ้อมในเครื่องก่อนได้: ./database/set-admin-remote.sh local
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
  echo "ระบุ database เช่น: ./database/set-admin-remote.sh <id-หรือ-ชื่อ>"
  echo "หรือซ้อมในเครื่อง: ./database/set-admin-remote.sh local"
  exit 1
fi

echo "== ตั้งรหัสผ่านใหม่ให้แอดมิน adam03 (ยาวอย่างน้อย 6 ตัว) =="
read -srp "รหัสผ่านใหม่: " PW1; echo
read -srp "พิมพ์ซ้ำอีกครั้ง: " PW2; echo
if [ "$PW1" != "$PW2" ]; then echo "รหัสไม่ตรงกัน เริ่มใหม่อีกครั้ง"; exit 1; fi
if [ ${#PW1} -lt 6 ]; then echo "รหัสผ่านสั้นเกินไป (ต้องยาวอย่างน้อย 6 ตัว)"; exit 1; fi

ESC=$(printf '%s' "$PW1" | sed "s/'/''/g")
TMP=$(mktemp /tmp/setadmin-XXXXXX.sql)
cat > "$TMP" <<SQL
INSERT INTO users (name, phone, password, role)
VALUES ('adam03', 'adam03', '$ESC', 'admin')
ON CONFLICT(phone) DO UPDATE SET role = 'admin', password = excluded.password;
SQL

echo "กำลังบันทึกลง database [$DB] $MODE ..."
npx wrangler d1 execute "$DB" $MODE -y --file "$TMP"
rm -f "$TMP"

echo "== ตรวจสอบผล =="
npx wrangler d1 execute "$DB" $MODE -y --command "SELECT id, name, phone, role FROM users WHERE phone = 'adam03';"
echo "เสร็จแล้ว: ล็อกอินด้วย adam03 + รหัสใหม่ได้เลย (ล็อกอินครั้งแรกระบบจะเข้ารหัสรหัสผ่านให้อัตโนมัติ)"
