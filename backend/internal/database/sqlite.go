// Package database opens the SQLite database and keeps its schema in sync
// with the GORM models.
package database

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/glebarez/sqlite" // pure-Go driver: no CGO, no C compiler needed
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"travelagency/internal/models"
)

// Open connects to the SQLite file at path, creating its folder if needed,
// and runs the schema migration.
//
// The pragmas are applied to every connection of the pool:
//   - journal_mode(WAL): readers do not block the writer and vice versa;
//   - busy_timeout(5000): a locked database is retried for 5 s before failing;
//   - foreign_keys(1): SQLite enforces the FK constraints declared on the models.
//
// _txlock=immediate makes write transactions take the write lock up front,
// which avoids "database is locked" errors when two requests write at once.
func Open(path string) (*gorm.DB, error) {
	if dir := filepath.Dir(path); dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("create database folder: %w", err)
		}
	}

	dsn := path + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_txlock=immediate"

	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		// A cache miss is a normal "record not found": do not log it as a problem.
		Logger: logger.New(log.New(os.Stdout, "", log.LstdFlags), logger.Config{
			SlowThreshold:             500 * time.Millisecond,
			LogLevel:                  logger.Warn,
			IgnoreRecordNotFoundError: true,
		}),
	})
	if err != nil {
		return nil, fmt.Errorf("open sqlite database %q: %w", path, err)
	}

	if err := db.AutoMigrate(
		&models.Destination{},
		&models.Hotel{},
		&models.Activity{},
		&models.Booking{},
		&models.BookingActivity{},
		&models.ApiCallLog{},
		&models.SyncRecord{},
		&models.WatchedPage{},
		&models.PageChange{},
		&models.FeedItem{},
		&models.FeedStatus{},
		&models.ExchangeRate{},
	); err != nil {
		return nil, fmt.Errorf("migrate schema: %w", err)
	}

	return db, nil
}
