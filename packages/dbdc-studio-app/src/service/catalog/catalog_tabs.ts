// The parts of the catalog as tabs of its pages: the objects and the indexes
import { useNavigate } from 'react-router-dom';

export function useCatalogTabs(part: 'objects' | 'indexes') {
    const navigate = useNavigate();
    return [
        { key: 'objects', label: 'Objects', selected: part === 'objects', onSelect: () => navigate('/catalog') },
        { key: 'indexes', label: 'Indexes', selected: part === 'indexes', onSelect: () => navigate('/catalog/indexes') },
    ];
}
