import { useState } from "react";
import { Box, MenuItem, TextField } from "@mui/material";
import LinksList from "./LinksList";
import TagsMenu from "./TagsMenu";
import { sortLinksByDate } from "../models/links";
import type { DateSortOrder } from "../models/links";
import type { LinkRecord, TagRecord } from "../types";

export default function LinksSection({ app, links, enabledTags, tags }: {
  app: string;
  links: LinkRecord[];
  enabledTags: TagRecord[];
  tags: TagRecord[];
}) {
  const [dateSortOrder, setDateSortOrder] = useState<DateSortOrder>("desc");
  const sortedLinks = sortLinksByDate(links, dateSortOrder);

  return (
    <Box>
      <TagsMenu
        app={app}
        enabledTags={enabledTags}
        linkCount={links.length}
        routeNamespace="tags"
        tags={tags}
      />
      <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
        <TextField
          select
          label="Sort by"
          variant="standard"
          size="small"
          value={dateSortOrder}
          onChange={(event) => setDateSortOrder(event.target.value as DateSortOrder)}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="desc">Date: newest first</MenuItem>
          <MenuItem value="asc">Date: oldest first</MenuItem>
        </TextField>
      </Box>
      <LinksList app={app} enabledTags={enabledTags} links={sortedLinks} />
    </Box>
  );
}
