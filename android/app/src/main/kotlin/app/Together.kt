package app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import core.ApiError
import core.Thanks
import java.text.NumberFormat

/** After somebody was found alive: a thank-you with what everybody did. */
@Composable fun Together(name: String, close: () -> Unit) {
    val model = LocalModel.current; var failed by remember { mutableStateOf(false) }
    val all by produceState<Thanks?>(null, model.online) { try { value = model.read("/api/cases/${model.caseId}/thanks") } catch (_: ApiError) { failed = true } }
    fun number(x: Double) = NumberFormat.getInstance(locale).apply { maximumFractionDigits = if (x < 10) 1 else 0 }.format(x)
    @Composable fun Line(icon: ImageVector, what: String, much: String) = Item({ Text(what) }, leadingContent = { Icon(icon, null) }, trailingContent = { Text(much, style = MaterialTheme.typography.titleMedium) })
    Page(t("Thank you!"), close) { padding ->
        val a = all
        if (a == null) Box(Modifier.fillMaxSize().padding(padding), Alignment.Center) { if (failed) Text(t("Can’t reach the server")) else CircularProgressIndicator() }
        else LazyColumn(Modifier.fillMaxSize(), contentPadding = padding) {
            item {
                Column(Modifier.fillMaxWidth().padding(24.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
                    Icon(Icons.Default.Favorite, null, Modifier.size(56.dp), colorResource(R.color.green))
                    Text(t("{name} has been found alive.", "name" to name), style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
                    if (a.mine.meters > 0) Text(t("You walked {distance} for this.", "distance" to km(a.mine.meters)), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
                }
            }
            item { Heading(t("What we did together")) }
            item {
                Line(Icons.AutoMirrored.Filled.DirectionsWalk, t("Distance"), km(a.total.meters))
                Line(Icons.Default.Schedule, t("Time spent searching"), t("{n} hours", "n" to number(a.total.ms / 3_600_000)))
                Line(Icons.Default.Map, t("Searched ground"), number(a.total.km2) + " km²")
                Line(Icons.Default.Group, t("Helpers"), "${a.total.helpers}")
                Line(Icons.Default.LocationOn, t("Reports"), "${a.total.reports}")
            }
            if (a.people.isNotEmpty()) {
                item { Heading(t("Who walked how much")) }
                items(a.people) { p -> Item({ Text(p.name, fontWeight = if (p.mine) FontWeight.Bold else null) }, leadingContent = { Face(p.avatar, 40.dp) }, trailingContent = { Text(km(p.meters), style = MaterialTheme.typography.bodyLarge) }) }
                item { Box(Modifier.padding(16.dp)) { Hint(t("Anonymous helpers are only in the total.")) } }
            }
        }
    }
}
