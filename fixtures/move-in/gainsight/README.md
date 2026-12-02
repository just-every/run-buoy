# Tideglass Gainsight CS rehearsal

These are invented UTF-8 Data Designer CSV exports for a customer success team with 24 staff and 500 active companies. The datasets follow Gainsight's [Download Data CSV](https://support.gainsight.com/docs/explore-details-in-data-designer) workflow. Their exact columns are selected fields and displayed labels, including the fictional tenant's custom Company fields `Notice Days` and `Renewal Evidence`, and its Timeline field `Attachment Link`. The [move-in guide](../../../docs/migrations.md#gainsight-data-designer-csv) lists the required selections. The data is synthetic and all addresses, websites and inaccessible links use example.com.

| Dataset | Exported | Mapped | Refused |
| --- | ---: | ---: | ---: |
| Company | 504 | 500 | 4 |
| Person | 203 | 201 | 2 |
| Company Person | 207 | 204 | 3 |
| Activity Timeline | 504 | 502 | 2 |
| User | 24 | 0 | 24 |
| Call To Action | 12 | 0 | 12 |
| Cockpit Template | 3 | 0 | 3 |

The four Company refusals are two former customers and two instances of one duplicate GSID. Person has two instances of one duplicate GSID. Company Person has a deleted Company reference, a missing Person and a second active link for the same pair. Its three valid former affiliations remain visible without active membership. The Timeline refusals are a deleted Company reference and a missing subject. Two Timeline links carry only their source text. The synthetic export includes Unicode, quotes, multiline and long notes, a UTF-8 BOM, a repeated daylight-saving wall time with different offsets, active and inactive users, closed and deleted CTAs, and inactive and deleted templates. [Gainsight User fields](https://support.gainsight.com/docs/gainsight-user-object) · [Cockpit object fields](https://support.gainsight.com/docs/cockpit-objects)
