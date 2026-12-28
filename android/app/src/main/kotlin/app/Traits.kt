package app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import core.*

/** What one has to know about the missing person. The list comes from the server, so a new chip needs no new app. */
fun Model.traitName(id: String) = if (id.startsWith("own:")) id.drop(4) else t(traits.firstOrNull { it.id == id }?.label ?: id)

private val RED = Color(0xFFB3001A)

/** Nobody may miss this: it stands over everything else in the panel, and again on the page. */
@Composable fun DangerCard(live: Live, short: Boolean = false, modifier: Modifier = Modifier) {
    val c = live.info; val model = LocalModel.current
    if (!c.danger || c.status != "active") return
    Card(modifier.fillMaxWidth(), RoundedCornerShape(20.dp), CardDefaults.cardColors(RED, Color.White)) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Default.Warning, null); Text(t("This person may be dangerous."), style = MaterialTheme.typography.titleMedium) }
            Text(t(if (c.hold) "Nobody should go out to search now. If you see them, keep away, and tell the team from where." else "Do not approach. Call 112."))
            val r = c.risk
            if (!short && r != null) {
                Tags(r.`is`.map { model.traitName(it) }, Color.White, Color.Black)
                Text(t("Who says so") + ": " + t(model.sources.firstOrNull { it.id == r.by }?.label ?: r.by), style = MaterialTheme.typography.bodySmall)
            }
            if (!short) Emergency()
        }
    }
}
@OptIn(ExperimentalLayoutApi::class)
@Composable fun Tags(all: List<String>, tint: Color = MaterialTheme.colorScheme.surfaceVariant, ink: Color = MaterialTheme.colorScheme.onSurfaceVariant) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (x in all) Surface(shape = RoundedCornerShape(50), color = tint, contentColor = ink) { Text(x, Modifier.padding(12.dp, 6.dp), style = MaterialTheme.typography.bodyMedium) }
    }
/** What a searcher should do, never why. */
@Composable fun TellList(tell: List<String>) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    for (x in tell) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Icon(Icons.Default.Visibility, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant); Text(t(x)) }
}

/** The part of the form where they are chosen. */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun TraitFields(traits: List<String>, change: (List<String>) -> Unit, risk: Risk, danger: (Risk) -> Unit, admin: Boolean, own: String, type: (String) -> Unit) {
    val model = LocalModel.current
    if (model.traits.isEmpty()) return
    fun of(group: String) = model.traits.filter { it.group == group }.map { it.id }
    @Composable fun chips(title: String?, ids: List<String>, on: List<String>, red: Boolean = false, set: (List<String>) -> Unit) {
        if (title != null) Hint(title)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (id in ids) FilterChip(id in on, { set(if (id in on) on - id else on + id) }, { Text(model.traitName(id)) },
                colors = if (red) FilterChipDefaults.filterChipColors(selectedContainerColor = RED, selectedLabelColor = Color.White) else FilterChipDefaults.filterChipColors())
        }
    }
    Text(t("What one has to know about them"), style = MaterialTheme.typography.titleMedium)
    Hint(t("Seen by the same people as “Health”. Searchers are only told what to do, not why."))
    chips(t("Condition"), of("state"), traits, set = change)
    chips(t("How they may behave"), of("ways") + traits.filter { it.startsWith("own:") }, traits, set = change)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.weight(1f)) { Field(own, type, t("Add your own")) }
        FilledTonalIconButton({ change(Risk.with(own, traits)); type("") }, enabled = own.isNotBlank()) { Icon(Icons.Default.Add, t("Add your own")) }
    }
    if (!admin) return
    Text(t("Danger to others"), style = MaterialTheme.typography.titleMedium)
    Hint(t("Call 112 first: this is a matter for the police. Everybody sees that they may be dangerous, but only the team sees why."))
    chips(null, of("danger"), risk.`is`, true) { danger(risk.copy(`is` = it)) }
    if (risk.`is`.isNotEmpty()) {
        chips(t("Who says so"), emptyList(), emptyList()) {}
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for (x in model.sources) FilterChip(x.id == risk.by, { danger(risk.copy(by = x.id)) }, { Text(t(x.label)) }) }
        Toggle(t("Volunteers may still go out"), risk.out, t("Only if the police agreed. Otherwise nobody can start searching, and those who are out are called back.")) { danger(risk.copy(out = it)) }
    }
}
