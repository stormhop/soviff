package store

import "database/sql"

func migrateChatPermissions(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var migrated bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM settings WHERE key='chatPermissionMigration')").Scan(&migrated); err != nil || migrated {
		return err
	}
	var hasSettings bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info('threads') WHERE name='settings_json')").Scan(&hasSettings); err != nil {
		return err
	}
	if hasSettings {
		_, err = tx.Exec(`UPDATE threads SET settings_json=json_set(settings_json,'$.mode',CASE
			WHEN json_extract(settings_json,'$.mode') = 'full' THEN 'full-access'
			WHEN json_extract(settings_json,'$.mode') IN ('ask','accept-edits','auto','full-access','own') THEN json_extract(settings_json,'$.mode')
			ELSE 'ask' END) WHERE json_valid(settings_json)`)
		if err != nil {
			return err
		}
	}
	_, err = tx.Exec(`UPDATE queue SET meta_json=json_set(meta_json,'$.settings.mode',CASE
			WHEN json_extract(meta_json,'$.settings.mode') = 'full' THEN 'full-access'
			WHEN json_extract(meta_json,'$.settings.mode') IN ('ask','accept-edits','auto','full-access','own') THEN json_extract(meta_json,'$.settings.mode')
			ELSE 'ask' END) WHERE json_valid(meta_json)`)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO settings(key,value,updated_at) VALUES('chatPermissionMigration','1',CURRENT_TIMESTAMP)`)
	if err != nil {
		return err
	}
	return tx.Commit()
}
