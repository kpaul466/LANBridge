package com.lanbridge.share

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Local SQLite database persisting all received & sent files AND real-time messages
 * along with the sending/receiving device name, optional caption/message text, speed,
 * saved folder location, and timestamp.
 */
class TransferHistoryDbHelper(context: Context) : SQLiteOpenHelper(
    context.applicationContext,
    DATABASE_NAME,
    null,
    DATABASE_VERSION
) {
    companion object {
        private const val DATABASE_NAME = "lanbridge_history.db"
        private const val DATABASE_VERSION = 4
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
        private const val COL_IS_MESSAGE = "is_message"
        private const val COL_MESSAGE_TEXT = "message_text"
        private const val COL_FILE_URI = "file_uri"
        private const val COL_TARGET_PEER_ID = "target_peer_id"
        private const val COL_REPLY_TO_SENDER = "reply_to_sender"
        private const val COL_REPLY_TO_TEXT = "reply_to_text"
        private const val COL_IS_FORWARDED = "is_forwarded"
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
                $COL_TIMESTAMP INTEGER NOT NULL,
                $COL_IS_MESSAGE INTEGER NOT NULL DEFAULT 0,
                $COL_MESSAGE_TEXT TEXT,
                $COL_FILE_URI TEXT,
                $COL_TARGET_PEER_ID TEXT,
                $COL_REPLY_TO_SENDER TEXT,
                $COL_REPLY_TO_TEXT TEXT,
                $COL_IS_FORWARDED INTEGER NOT NULL DEFAULT 0
            )
            """.trimIndent()
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_transfer_ts ON $TABLE_TRANSFERS ($COL_TIMESTAMP DESC)"
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            runCatching {
                db.execSQL("ALTER TABLE $TABLE_TRANSFERS ADD COLUMN $COL_IS_MESSAGE INTEGER NOT NULL DEFAULT 0")
            }
            runCatching {
                db.execSQL("ALTER TABLE $TABLE_TRANSFERS ADD COLUMN $COL_MESSAGE_TEXT TEXT")
            }
        }
        if (oldVersion < 3) {
            runCatching {
                db.execSQL("ALTER TABLE $TABLE_TRANSFERS ADD COLUMN $COL_FILE_URI TEXT")
            }
            runCatching {
                db.execSQL("ALTER TABLE $TABLE_TRANSFERS ADD COLUMN $COL_TARGET_PEER_ID TEXT")
            }
        }
        if (oldVersion < 4) {
            runCatching {
                db.execSQL("ALTER TABLE $TABLE_TRANSFERS ADD COLUMN $COL_REPLY_TO_SENDER TEXT")
            }
            runCatching {
                db.execSQL("ALTER TABLE $TABLE_TRANSFERS ADD COLUMN $COL_REPLY_TO_TEXT TEXT")
            }
            runCatching {
                db.execSQL("ALTER TABLE $TABLE_TRANSFERS ADD COLUMN $COL_IS_FORWARDED INTEGER NOT NULL DEFAULT 0")
            }
        }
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
            put(COL_IS_MESSAGE, if (record.isMessage) 1 else 0)
            put(COL_MESSAGE_TEXT, record.messageText)
            put(COL_FILE_URI, record.fileUri)
            put(COL_TARGET_PEER_ID, record.targetPeerId)
            put(COL_REPLY_TO_SENDER, record.replyToSender)
            put(COL_REPLY_TO_TEXT, record.replyToText)
            put(COL_IS_FORWARDED, if (record.isForwarded) 1 else 0)
        }
        writableDatabase.insertWithOnConflict(
            TABLE_TRANSFERS,
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun deleteTransfer(id: String) {
        writableDatabase.delete(TABLE_TRANSFERS, "$COL_ID = ?", arrayOf(id))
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
            val idxIsMsg = cursor.getColumnIndex(COL_IS_MESSAGE)
            val idxMsgText = cursor.getColumnIndex(COL_MESSAGE_TEXT)
            val idxFileUri = cursor.getColumnIndex(COL_FILE_URI)
            val idxTargetPeerId = cursor.getColumnIndex(COL_TARGET_PEER_ID)
            val idxReplySender = cursor.getColumnIndex(COL_REPLY_TO_SENDER)
            val idxReplyText = cursor.getColumnIndex(COL_REPLY_TO_TEXT)
            val idxForwarded = cursor.getColumnIndex(COL_IS_FORWARDED)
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
                        timestampMillis = cursor.getLong(cursor.getColumnIndexOrThrow(COL_TIMESTAMP)),
                        isMessage = idxIsMsg >= 0 && cursor.getInt(idxIsMsg) == 1,
                        messageText = if (idxMsgText >= 0) cursor.getString(idxMsgText) else null,
                        fileUri = if (idxFileUri >= 0) cursor.getString(idxFileUri) else null,
                        targetPeerId = if (idxTargetPeerId >= 0) cursor.getString(idxTargetPeerId) else null,
                        replyToSender = if (idxReplySender >= 0) cursor.getString(idxReplySender) else null,
                        replyToText = if (idxReplyText >= 0) cursor.getString(idxReplyText) else null,
                        isForwarded = idxForwarded >= 0 && cursor.getInt(idxForwarded) == 1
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
