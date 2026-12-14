package io.github.prinswren.toolagen

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object AlertStorage {
    private const val PREFS_NAME = "toolagen_alerts_v1"
    private const val KEY_CONFIG_JSON = "config_json"
    private const val KEY_FIRED_FULL = "fired_full"
    private const val KEY_FIRED_BUFF = "fired_buff"
    private const val KEY_FIRED_TICKS = "fired_ticks"
    private const val KEY_FIRED_BOUNTY = "fired_bounty_keys"
    private const val KEY_FIRED_MUHELP = "fired_muhelp_keys"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun saveConfigFromWeb(context: Context, jsonStr: String): JSONObject? {
        val obj = try {
            JSONObject(jsonStr)
        } catch (_: Exception) {
            return null
        }

        val edging = obj.optJSONObject("edging")
        val bounty = obj.optJSONObject("bounty")
        val muHelper = obj.optJSONObject("muHelper")

        val editor = prefs(context).edit()
        editor.putString(KEY_CONFIG_JSON, jsonStr)

        if (edging != null) {
            // Only write non-empty web fires or clear when toggle is explicitly disabled;
            // explicit user re-arms use clearFiredKey() so stale pre-resume snapshots never clobber background fires.
            val webFull = edging.optString("firedFull", "")
            val webBuff = edging.optString("firedBuff", "")
            val webTicks = edging.optString("firedTicks", "")
            if (!edging.optBoolean("full", false)) {
                editor.putString(KEY_FIRED_FULL, "")
            } else if (webFull.isNotEmpty()) {
                editor.putString(KEY_FIRED_FULL, webFull)
            }
            if (!edging.optBoolean("buff", false)) {
                editor.putString(KEY_FIRED_BUFF, "")
            } else if (webBuff.isNotEmpty()) {
                editor.putString(KEY_FIRED_BUFF, webBuff)
            }
            if (!edging.optBoolean("ticks", false)) {
                editor.putString(KEY_FIRED_TICKS, "")
            } else if (webTicks.isNotEmpty()) {
                editor.putString(KEY_FIRED_TICKS, webTicks)
            }
        }

        if (bounty != null) {
            // Union existing background-fired keys with web keys (explicit Reset uses clearFiredKey("bounty"))
            val merged = getFiredBountyKeys(context)
            val arr = bounty.optJSONArray("notifiedKeys")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i, "")
                    if (v.isNotEmpty()) merged.add(v)
                }
            }
            editor.putString(KEY_FIRED_BOUNTY, JSONArray(merged.toList().takeLast(80)).toString())
        }

        if (muHelper != null) {
            val merged = getFiredMuHelpKeys(context)
            val arr = muHelper.optJSONArray("notifiedKeys")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i, "")
                    if (v.isNotEmpty()) merged.add(v)
                }
            }
            editor.putString(KEY_FIRED_MUHELP, JSONArray(merged.toList().takeLast(80)).toString())
        }

        editor.apply()
        return obj
    }

    fun clearFiredKey(context: Context, kind: String) {
        val editor = prefs(context).edit()
        when (kind) {
            "full" -> editor.putString(KEY_FIRED_FULL, "")
            "buff" -> editor.putString(KEY_FIRED_BUFF, "")
            "ticks" -> editor.putString(KEY_FIRED_TICKS, "")
            "bounty" -> editor.putString(KEY_FIRED_BOUNTY, "[]")
            "muhelper" -> editor.putString(KEY_FIRED_MUHELP, "[]")
        }
        editor.apply()
    }

    fun getConfig(context: Context): JSONObject? {
        val raw = prefs(context).getString(KEY_CONFIG_JSON, null) ?: return null
        return try {
            JSONObject(raw)
        } catch (_: Exception) {
            null
        }
    }

    fun getFiredFull(context: Context): String =
        prefs(context).getString(KEY_FIRED_FULL, "") ?: ""

    fun setFiredFull(context: Context, key: String) {
        prefs(context).edit().putString(KEY_FIRED_FULL, key).apply()
    }

    fun getFiredBuff(context: Context): String =
        prefs(context).getString(KEY_FIRED_BUFF, "") ?: ""

    fun setFiredBuff(context: Context, key: String) {
        prefs(context).edit().putString(KEY_FIRED_BUFF, key).apply()
    }

    fun getFiredTicks(context: Context): String =
        prefs(context).getString(KEY_FIRED_TICKS, "") ?: ""

    fun setFiredTicks(context: Context, key: String) {
        prefs(context).edit().putString(KEY_FIRED_TICKS, key).apply()
    }

    fun getFiredBountyKeys(context: Context): MutableSet<String> {
        val out = LinkedHashSet<String>()
        val raw = prefs(context).getString(KEY_FIRED_BOUNTY, null) ?: return out
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val k = arr.optString(i, "")
                if (k.isNotEmpty()) out.add(k)
            }
        } catch (_: Exception) {
        }
        return out
    }

    fun addFiredBountyKeys(context: Context, keys: Collection<String>) {
        if (keys.isEmpty()) return
        val existing = getFiredBountyKeys(context)
        existing.addAll(keys)
        val trimmed = existing.toList().takeLast(80)
        prefs(context).edit().putString(KEY_FIRED_BOUNTY, JSONArray(trimmed).toString()).apply()
    }

    fun getFiredMuHelpKeys(context: Context): MutableSet<String> {
        val out = LinkedHashSet<String>()
        val raw = prefs(context).getString(KEY_FIRED_MUHELP, null) ?: return out
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val k = arr.optString(i, "")
                if (k.isNotEmpty()) out.add(k)
            }
        } catch (_: Exception) {
        }
        return out
    }

    fun addFiredMuHelpKeys(context: Context, keys: Collection<String>) {
        if (keys.isEmpty()) return
        val existing = getFiredMuHelpKeys(context)
        existing.addAll(keys)
        val trimmed = existing.toList().takeLast(80)
        prefs(context).edit().putString(KEY_FIRED_MUHELP, JSONArray(trimmed).toString()).apply()
    }

    fun getBackgroundFiredStateJson(context: Context): String {
        val obj = JSONObject()
        obj.put("full", getFiredFull(context))
        obj.put("buff", getFiredBuff(context))
        obj.put("ticks", getFiredTicks(context))
        obj.put("bountyKeys", JSONArray(getFiredBountyKeys(context).toList()))
        obj.put("muHelpKeys", JSONArray(getFiredMuHelpKeys(context).toList()))
        return obj.toString()
    }
}
