using System.Globalization;
using System.Text;
using System.Text.Json;

namespace Intera.Common.Infrastructure.Atlassian;

/// <summary>
/// Flattens Atlassian Document Format (ADF) values into plain readable text.
/// </summary>
public static class AdfText
{
    private static readonly HashSet<string> BlockTypes = new(StringComparer.Ordinal)
    {
        "paragraph", "heading", "codeBlock", "blockquote", "panel", "rule", "bulletList", "orderedList", "listItem",
        "table", "tableRow", "tableCell", "tableHeader", "expand", "nestedExpand", "mediaSingle", "mediaGroup",
        "taskList", "taskItem", "decisionList", "decisionItem", "layoutSection", "layoutColumn", "blockCard",
        "embedCard", "bodiedExtension", "extension", "doc"
    };

    public static string? ToText(JsonElement? value)
    {
        if (value is not { } element)
        {
            return null;
        }

        switch (element.ValueKind)
        {
            case JsonValueKind.String:
                return element.GetString() is { Length: > 0 } text ? text : null;

            case JsonValueKind.Object when string.Equals(NodeType(element), "doc", StringComparison.Ordinal):
                var rendered = Normalise(RenderBlock(element));
                return rendered.Length == 0 ? null : rendered;

            default:
                return null;
        }
    }

    private static string RenderBlock(JsonElement node)
    {
        var type = NodeType(node);

        switch (type)
        {
            case "paragraph" or "heading" or "codeBlock" or "decisionItem":
                return RenderInline(node);

            case "taskItem":
                var done = string.Equals(AtlassianJson.String(AtlassianJson.Object(node, "attrs"), "state"), "DONE", StringComparison.OrdinalIgnoreCase);
                return (done ? "[x] " : "[ ] ") + RenderInline(node);

            case "rule":
                return "---";

            case "bulletList":
                return string.Join("\n", Children(node).Select(item => Prefix("- ", RenderBlock(item))));

            case "orderedList":
                var start = AtlassianJson.Long(AtlassianJson.Object(node, "attrs"), "order") ?? 1;
                return string.Join("\n", Children(node).Select((item, index) =>
                    Prefix($"{(start + index).ToString(CultureInfo.InvariantCulture)}. ", RenderBlock(item))));

            case "table":
                return string.Join("\n", Children(node).Select(RenderBlock));

            case "tableRow":
                return string.Join(" | ", Children(node).Select(cell => RenderBlock(cell).Replace('\n', ' ').Trim()));

            case "blockCard" or "embedCard":
                return AtlassianJson.String(AtlassianJson.Object(node, "attrs"), "url") ?? string.Empty;

            case "media" or "mediaSingle" or "mediaGroup" or "mediaInline":
                return string.Empty;

            default:
                var children = Children(node).ToList();
                if (children.Count == 0)
                {
                    return RenderInlineNode(node);
                }

                return children.Any(static child => BlockTypes.Contains(NodeType(child) ?? string.Empty))
                    ? string.Join("\n", children.Select(RenderBlock).Where(static text => text.Length > 0))
                    : RenderInline(node);
        }
    }

    private static string RenderInline(JsonElement node)
    {
        var text = new StringBuilder();
        foreach (var child in Children(node))
        {
            text.Append(BlockTypes.Contains(NodeType(child) ?? string.Empty) ? RenderBlock(child) : RenderInlineNode(child));
        }

        return text.ToString();
    }

    private static string RenderInlineNode(JsonElement node)
    {
        var attrs = AtlassianJson.Object(node, "attrs");

        return NodeType(node) switch
        {
            "text" => AtlassianJson.String(node, "text") ?? string.Empty,
            "hardBreak" => "\n",
            "mention" => AtlassianJson.String(attrs, "text") ?? string.Empty,
            "emoji" => AtlassianJson.String(attrs, "text") ?? AtlassianJson.String(attrs, "shortName") ?? string.Empty,
            "inlineCard" => AtlassianJson.String(attrs, "url") ?? string.Empty,
            "status" => AtlassianJson.String(attrs, "text") ?? string.Empty,
            "date" => AtlassianJson.Long(attrs, "timestamp") is { } ms
                ? DateTimeOffset.FromUnixTimeMilliseconds(ms).UtcDateTime.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                : AtlassianJson.String(attrs, "timestamp") is { } raw && long.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
                    ? DateTimeOffset.FromUnixTimeMilliseconds(parsed).UtcDateTime.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                    : string.Empty,
            _ => Children(node).Any() ? RenderInline(node) : AtlassianJson.String(node, "text") ?? string.Empty
        };
    }

    private static IEnumerable<JsonElement> Children(JsonElement node) =>
        AtlassianJson.Array(node, "content").Where(static child => child.ValueKind == JsonValueKind.Object);

    private static string? NodeType(JsonElement node) => AtlassianJson.String(node, "type");

    private static string Prefix(string prefix, string text)
    {
        var indent = new string(' ', prefix.Length);
        var lines = text.Split('\n');
        return prefix + string.Join("\n", lines.Select((line, index) => index == 0 ? line : indent + line));
    }

    private static string Normalise(string text)
    {
        var lines = text.Replace("\r", string.Empty, StringComparison.Ordinal).Split('\n').Select(static line => line.TrimEnd());
        var result = new StringBuilder();
        var blank = 0;

        foreach (var line in lines)
        {
            if (line.Length == 0)
            {
                blank++;
                if (blank > 1)
                {
                    continue;
                }
            }
            else
            {
                blank = 0;
            }

            if (result.Length > 0)
            {
                result.Append('\n');
            }

            result.Append(line);
        }

        return result.ToString().Trim('\n', ' ');
    }
}
