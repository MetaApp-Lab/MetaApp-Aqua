package com.example.helloworld

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams
import android.view.Window
import android.widget.LinearLayout
import android.widget.TextView

internal class AquaPanel(activity: Activity, title: Int) : Dialog(activity) {
    private val rows: LinearLayout

    init {
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        setContentView(R.layout.aqua_panel)
        setCanceledOnTouchOutside(true)
        window!!.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setGravity(Gravity.BOTTOM)
            setLayout(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
            setDimAmount(.38f)
            setTitle(context.getString(title))
        }
        rows = checkNotNull(findViewById<LinearLayout>(R.id.panel_rows))
        checkNotNull(findViewById<TextView>(R.id.panel_title)).setText(title)
        checkNotNull(findViewById<View>(R.id.panel_close)).setOnClickListener { dismiss() }
    }

    fun introduction(textId: Int) {
        checkNotNull(findViewById<TextView>(R.id.panel_intro)).apply {
            setText(textId)
            visibility = View.VISIBLE
        }
    }

    private fun row(icon: Int, label: String, checked: Boolean = false): TextView {
        val item = layoutInflater.inflate(R.layout.aqua_row, rows, false) as TextView
        item.text = label
        item.setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, if (checked) R.drawable.ic_check else 0, 0)
        rows.addView(item)
        return item
    }

    fun choice(icon: Int, name: String, checked: Boolean, select: () -> Unit) {
        row(icon, name, checked).apply {
            isSelected = checked
            isFocusable = true
            setBackgroundResource(R.drawable.aqua_choice)
            setOnClickListener { select(); dismiss() }
        }
    }

    fun instruction(icon: Int, text: Int) {
        val item = row(icon, context.getString(text))
        item.compoundDrawablesRelative[0]?.mutate()?.setTint(context.getColor(R.color.panel_accent))
    }
}
