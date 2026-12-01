using System.Globalization;
using System.Text.Json;

namespace Intera.Common.Infrastructure.Atlassian;

/// <summary>
/// Reading values out of Jira Platform v3, Agile 1.0, and Jira Service Management JSON payloads.
/// </summary>
public static class AtlassianJson
{
    private static readonly string[] TimestampFormats =
    [
        "yyyy-MM-dd'T'HH:mm:ss.fffzzz",
        "yyyy-MM-dd'T'HH:mm:sszzz",
        "yyyy-MM-dd'T'HH:mm:ss.fffK",
        "yyyy-MM-dd'T'HH:mm:ssK"
    ];

    public static JsonElement? Object(JsonElement? element, string name) =>
        element is { } value ? Object(value, name) : null;

    public static JsonElement? Object(JsonElement element, string name) =>
        Property(element, name) is { ValueKind: JsonValueKind.Object } value ? value : null;

    public static IEnumerable<JsonElement> Array(JsonElement? element, string name) =>
        element is { } value ? Array(value, name) : [];

    public static IEnumerable<JsonElement> Array(JsonElement element, string name) =>
        Property(element, name) is { ValueKind: JsonValueKind.Array } value ? value.EnumerateArray() : [];

    public static string? String(JsonElement? element, string name) =>
        element is { } value ? String(value, name) : null;

    public static string? String(JsonElement element, string name) =>
        Property(element, name) is { } value ? Text(value) : null;

    public static long? Long(JsonElement? element, string name) =>
        element is { } value ? Long(value, name) : null;

    public static long? Long(JsonElement element, string name) =>
        Decimal(element, name) is { } number && number == Math.Truncate(number) ? (long)number : null;

    public static decimal? Decimal(JsonElement? element, string name) =>
        element is { } value ? Decimal(value, name) : null;

    public static decimal? Decimal(JsonElement element, string name)
    {
        if (Property(element, name) is not { } value)
        {
            return null;
        }

        return value.ValueKind switch
        {
            JsonValueKind.Number when value.TryGetDecimal(out var number) => number,
            JsonValueKind.String when decimal.TryParse(value.GetString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed) => parsed,
            _ => null
        };
    }

    public static bool? Boolean(JsonElement? element, string name) =>
        element is { } value ? Boolean(value, name) : null;

    public static bool? Boolean(JsonElement element, string name)
    {
        if (Property(element, name) is not { } value)
        {
            return null;
        }

        return value.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            JsonValueKind.String when bool.TryParse(value.GetString(), out var flag) => flag,
            _ => null
        };
    }

    /// <summary>
    /// Reads a timestamp stored as ISO text, epoch milliseconds, or JSM's <c>{ iso8601, jira, epochMillis }</c> object.
    /// </summary>
    public static DateTime? Timestamp(JsonElement? element, string name) =>
        element is { } value ? Timestamp(value, name) : null;

    public static DateTime? Timestamp(JsonElement element, string name)
    {
        if (Property(element, name) is not { } prop)
        {
            return null;
        }

        return TimestampValue(prop);
    }

    public static DateTime? TimestampValue(JsonElement prop)
    {
        if (prop.ValueKind == JsonValueKind.Number && prop.TryGetInt64(out var milliseconds))
        {
            return DateTimeOffset.FromUnixTimeMilliseconds(milliseconds).UtcDateTime;
        }

        if (prop.ValueKind == JsonValueKind.Object)
        {
            if (ParseTimestamp(String(prop, "iso8601") ?? String(prop, "jira")) is { } iso)
            {
                return iso;
            }

            if (Long(prop, "epochMillis") is { } epochMs)
            {
                return DateTimeOffset.FromUnixTimeMilliseconds(epochMs).UtcDateTime;
            }

            return null;
        }

        return ParseTimestamp(Text(prop));
    }

    /// <summary>
    /// Reads a JSM duration object (<c>{ millis: 9000000 }</c>) or millisecond scalar as minutes rounded to 2 decimals.
    /// </summary>
    public static decimal? DurationMinutes(JsonElement? element, string name)
    {
        if (element is not { } parent || Property(parent, name) is not { } prop)
        {
            return null;
        }

        var millis = prop.ValueKind == JsonValueKind.Object
            ? Decimal(prop, "millis")
            : prop.ValueKind == JsonValueKind.Number && prop.TryGetDecimal(out var raw)
                ? raw
                : null;

        return millis is { } ms ? Math.Round(ms / 60_000m, 2) : null;
    }

    public static DateTime? Date(JsonElement? element, string name) =>
        element is { } value ? Date(value, name) : null;

    public static DateTime? Date(JsonElement element, string name) => ParseDate(String(element, name));

    public static DateTime? ParseTimestamp(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        var trimmed = text.Trim();
        if (trimmed.Length > 5
            && trimmed[^5] is '+' or '-'
            && char.IsAsciiDigit(trimmed[^4]) && char.IsAsciiDigit(trimmed[^3])
            && char.IsAsciiDigit(trimmed[^2]) && char.IsAsciiDigit(trimmed[^1]))
        {
            trimmed = $"{trimmed[..^2]}:{trimmed[^2..]}";
        }

        if (DateTimeOffset.TryParseExact(trimmed, TimestampFormats, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var exact))
        {
            return exact.UtcDateTime;
        }

        return DateTimeOffset.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var parsed)
            ? parsed.UtcDateTime
            : null;
    }

    public static DateTime? ParseDate(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        return DateTime.TryParseExact(text.Trim()[..Math.Min(10, text.Trim().Length)], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
            ? DateTime.SpecifyKind(date, DateTimeKind.Unspecified)
            : null;
    }

    public static string? Join(IEnumerable<string?> values)
    {
        var present = values.Where(static value => !string.IsNullOrEmpty(value)).ToList();
        return present.Count == 0 ? null : string.Join(", ", present);
    }

    public static string? Text(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => value.GetString() is { Length: > 0 } text ? text : null,
        JsonValueKind.Number => value.GetRawText(),
        JsonValueKind.True => "true",
        JsonValueKind.False => "false",
        _ => null
    };

    public static JsonElement? Property(JsonElement? element, string name) =>
        element is { } value ? Property(value, name) : null;

    public static JsonElement? Property(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object
        && element.TryGetProperty(name, out var value)
        && value.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined)
            ? value
            : null;
}
