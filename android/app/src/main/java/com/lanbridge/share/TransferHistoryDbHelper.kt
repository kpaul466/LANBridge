package com.lanbridge.share

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Local SQLite database persisting all received & sent file history along with
 * the sending/receiving device name, speed, saved folder location, and timestamp.
 */
class TransferHistoryDbHelper(context: Context) : SQLiteOpenHelper(
    context.applicationContext,
    DATABASE_NAME,
    null,
    DATABASE_VERSION
) {
    companion object {
        private const val DATABASE_NAME = "lanbridge_history.db"
        private const val DATABASE_VERSION = 1
        private const val TABLE_TRANSFERS = "transfer_history"

        private const val COL_ID = "id"
        private const val COL_FILE_NAME = "file_name"
        private const val COL_FILE_SIZE = "file_size"
        private const val COL_MIME_TYPE = "mime_type"
        private const val COL_PEER_NAME = "peer_name"
        private const val COL_DIRECTION = "direction"
        private const val COL_PROGRESS = "progress_percent"
        private const val COL_SPEED = "speed_mbps"
        private const val COL_STATUS = "status"
        private const val COL_SAVED_LOCATION = "saved_location"
        private const val COL_ERROR = "error_message"
        private const val COL_TIMESTAMP = "timestamp_millis"
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_TRANSFERS (
                $COL_ID TEXT PRIMARY KEY,
                $COL_FILE_NAME TEXT NOT NULL,
                $COL_FILE_SIZE INTEGER NOT NULL,
                $COL_MIME_TYPE TEXT NOT NULL,
                $COL_PEER_NAME TEXT NOT NULL,
                $COL_DIRECTION TEXT NOT NULL,
                $COL_PROGRESS INTEGER NOT NULL,
                $COL_SPEED REAL NOT NULL,
                $COL_STATUS TEXT NOT NULL,
                $COL_SAVED_LOCATION TEXT,
                $COL_ERROR TEXT,
                $COL_TIMESTAMP INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_transfer_ts ON $TABLE_TRANSFERS ($COL_TIMESTAMP DESC)"
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        onCreate(db)
    }

    fun upsertTransfer(record: TransferRecord) {
        val values = ContentValues().apply {
            put(COL_ID, record.id)
            put(COL_FILE_NAME, record.fileName)
            put(COL_FILE_SIZE, record.fileSize)
            put(COL_MIME_TYPE, record.mimeType)
            put(COL_PEER_NAME, record.peerName)
            put(COL_DIRECTION, record.direction.name)
            put(COL_PROGRESS, record.progressPercent)
            put(COL_SPEED, record.speedMbps)
            put(COL_STATUS, record.status.name)
            put(COL_SAVED_LOCATION, record.savedLocation)
            put(COL_ERROR, record.errorMessage)
            put(COL_TIMESTAMP, record.timestampMillis)
        }
        writableDatabase.insertWithOnConflict(
            TABLE_TRANSFERS,
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun loadAllTransfers(limit: Int = 250): List<TransferRecord> {
        val result = mutableListOf<TransferRecord>()
        readableDatabase.query(
            TABLE_TRANSFERS,
            null,
            null,
            null,
            null,
            null,
            "$COL_TIMESTAMP DESC",
            limit.toString()
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val direction = runCatching {
                    TransferDirection.valueOf(cursor.getString(cursor.getColumnIndexOrThrow(COL_DIRECTION)))
                }.getOrDefault(TransferDirection.RECEIVED)
                val status = runCatching {
                    TransferStatus.valueOf(cursor.getString(cursor.getColumnIndexOrThrow(COL_STATUS)))
                }.getOrDefault(TransferStatus.COMPLETED)

                result.add(
                    TransferRecord(
                        id = cursor.getString(cursor.getColumnIndexOrThrow(COL_ID)),
                        fileName = cursor.getString(cursor.getColumnIndexOrThrow(COL_FILE_NAME)),
                        fileSize = cursor.getLong(cursor.getColumnIndexOrThrow(COL_FILE_SIZE)),
                        mimeType = cursor.getString(cursor.getColumnIndexOrThrow(COL_MIME_TYPE)),
                        peerName = cursor.getString(cursor.getColumnIndexOrThrow(COL_PEER_NAME)),
                        direction = direction,
                        progressPercent = cursor.getInt(cursor.getColumnIndexOrThrow(COL_PROGRESS)),
                        speedMbps = cursor.getDouble(cursor.getColumnIndexOrThrow(COL_SPEED)),
                        status = status,
                        savedLocation = cursor.getString(cursor.getColumnIndexOrThrow(COL_SAVED_LOCATION)),
                        errorMessage = cursor.getString(cursor.getColumnIndexOrThrow(COL_ERROR)),
                        timestampMillis = cursor.getLong(cursor.getColumnIndexOrThrow(COL_TIMESTAMP))
                    )
                )
            }
        }
        return result
    }

    fun clearSettledTransfers() {
        writableDatabase.delete(
            TABLE_TRANSFERS,
            "$COL_STATUS != ?",
            arrayOf(TransferStatus.IN_PROGRESS.name)
        )
    }
}
